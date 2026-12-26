/**
 * What changed, for the people who use Vantage: newest first, in their words rather than the code's. "What's new" shows
 * these, and marks the menu until someone has read the newest. Add an entry for a change a Marine would notice; the
 * engineering record is the pull requests and the decision records in docs/engineering/ADR.
 */
export interface Change { date: string; title: string; items: string[] }

export const CHANGES: Change[] = [
  {
    date: '2026-12-21',
    title: 'Adding people stays inside your Unit Instance, and daily backups',
    items: [
      'Add them now works only for someone already in your Unit Instance. Anyone else is sent an invitation, and joins when they accept it.',
      'Vantage now keeps a checked copy of its database every day, beside the database, without anyone setting it up.',
    ],
  },
  {
    date: '2026-12-18',
    title: 'Bring people in by name, and one word for the work',
    items: [
      'A leader can bring in anyone with an account by their username: send an invitation they accept from their notices, or add them at once. They are told who added them and whom to ask to be removed.',
      'Being given a role, or joining a unit, no longer signs you out. It applies at once. Having a role taken away still signs you out.',
      'The queue, Today and every page about the work now call each piece of work a document.',
      'Reports & Analytics is now Evaluations & Reports.',
      'While Vantage is being updated, it shows a page saying so and opens again by itself when it is back, in place of the host’s error page. A change you save in that minute says to try again.',
      'On this commercial copy, wrong passwords from one place now lock out that place, not the account itself, so someone guessing cannot lock you out. The account still locks after many more tries from anywhere.',
      'The sign-in page says this copy runs on commercial hosting, and what not to enter until your command approves it. The site statement names who builds and runs Vantage, and how to reach him.',
    ],
  },
  {
    date: '2026-12-18',
    title: 'Signed in while you work, and quicker pages',
    items: [
      'Typing, clicking and scrolling count as activity now, so writing a long entry no longer signs you out while you work. A page left open with nobody at it still signs out.',
      'After a sign-out for inactivity, signing in again in the same tab puts you back on the page you were on. Text you had not saved is still cleared.',
      'A tab left open in the background no longer signs you out of the tab you are working in.',
      'A page opens at once on its first visit, without the short pause it had, and Vantage downloads at about a quarter of the size.',
      'Clear queue says how many cases it will delete and whose open work is among them before you confirm. Anyone whose open work is deleted is told.',
      'Undo brings a deleted case back whole: questions that were open on it are open again.',
      'Marking a case done, claiming one and checking a task off each offer Undo on the message that follows, on Today and in the queue. A message with Undo stays ten seconds, and longer while the pointer is on it.',
      'Import work reads more of the dates and amounts reports use: 30-DEC-2026, 20261230, December 30, 2026, a date with a time after it, 1,234.56- and an amount marked as a credit. An amount it cannot read exactly is left blank with the reason beside the row, never rounded or guessed, and a sheet’s Total row is no longer brought in as a case.',
      'When a whole column of dates or amounts cannot be read, the preview says so once at the top.',
      'Log activity reads “closed 3 of 5 NULOs” as three, and “dated 30 Nov 26” as a date.',
      'An activity dated more than a day ahead is refused, so a year typed wrong is caught as you save. Plan work to come as a task.',
      'Downloads are named for your own day, not the server’s.',
      'Tick boxes are larger, and in the queue the whole cell around a box answers the click. The smallest text is now 12 pixels.',
      'The queue has Compact rows under the list: one line to a case, so a laptop screen shows half again as many. The choice stays with this browser.',
      'Someone in no unit yet sees a box on Today to type their join code, not only in Settings.',
      'Essentials only asks before it turns every module off, and names the unit it reaches.',
      'A hand-off with no note says “No reason given” in the case history.',
      'While a window is open, messages show at the top of the screen, clear of its buttons.',
      'Editing a role folds its position and colour away, as they rarely change.',
    ],
  },
  {
    date: '2026-12-17',
    title: 'Fewer steps on the screens you work in every day',
    items: [
      'Import work reads a plain report without asking. A file with one sheet and its headings on the first row goes straight to the preview, which says how it was read and who the work is for. Change how it is read is there for a sheet it read wrongly.',
      'Drop a report anywhere on the queue to start importing it.',
      'A case you hold opens on the step’s form, directly under its heading, with what to do in a sentence. Recording a step leaves the cursor in the next one. The sheet row is under the form.',
      'Copy is beside the document number at the top of every case, and Extended view is a switch in the case’s heading.',
      'On Today, check a task off with its circle and log it from the notice that follows. Claim work on its row under Open to claim, and mark work that follows no procedure Done on its row.',
      'The queue shows a fifteen-character document number whole, and a longer one wraps to a second line instead of being cut.',
      'The box in the queue’s heading ticks every row on the page, to hand a page of work to one person or copy it out to a spreadsheet.',
    ],
  },
  {
    date: '2026-12-17',
    title: 'Faster pages, and fewer steps to hand out work',
    items: [
      'Pages no longer fade, slide or count up as they open, and nothing behind a dialog is blurred. On a slower work computer, a page you have opened before appears much sooner, and typing in Log activity keeps up with you.',
      'The pages you use most load in the background while you read Today, so opening the queue or your tasks does not wait on a download.',
      'Assign work from the queue itself: select the name under Held by on any row and choose who takes it. For several rows, select them and choose Assign to. A note is optional now; Update selected is still there when you want one, or a preview first.',
      'The whole queue row fits a laptop screen, with every button in view and the holder’s full name, and the list uses the height of the window.',
      'On a unit’s Roles page, each role you can give has Add person: choose a member and they hold it. Remove is beside each name.',
      'Today opens with Start here: log what you did, add a task, pick up work and, for a leader, hand out work.',
      'In the Unit Manager console, Modules has Essentials only, which turns the optional parts off in one step so the menu is short.',
    ],
  },
  {
    date: '2026-12-15',
    title: 'A manual for every task',
    items: [
      'Help has a Manual: every task written the same way, from what it is for to who may do it, with pictures of the screens. Its eighteen chapters cover signing in, the parts of every page, finding your way, roles and permissions, the financial management modules, your records, working transactions in the queue, diagnosing and resolving them, the reporting tools, JEPES and FITREP input, training, awards, counseling and duty records, the dashboards leaders and administrators use, configuring a Unit Instance, managing users, the demonstration environment, notifications and announcements, troubleshooting, and security and data handling.',
      'Download the whole manual as a PDF to print or train with. A glossary spells out every acronym it uses.',
    ],
  },
  {
    date: '2026-12-15',
    title: 'Search and filter a unit’s access log',
    items: [
      'A unit’s Access log now works like the audit trail in the console: search it, pick an action, a category or dates, and narrow it to one person, then load older entries as before.',
      'It shows everything recorded in the unit, and marks an entry made by Vantage support. Where someone signed in from is never shown there.',
    ],
  },
  {
    date: '2026-12-15',
    title: 'Invite people from the console',
    items: [
      'The Unit Manager console has an Invitations page: choose a unit, then send a named invitation or make a join code for a formation, exactly as a unit leader does on the unit’s own Invitations page.',
    ],
  },
  {
    date: '2026-12-15',
    title: 'Units read the same wherever you manage them',
    items: [
      'A unit’s Units page and the console’s Units and teams page now show the same tree, with each unit’s leader, and make, move and archive units and teams in the same way. Both can show only the teams.',
      'A unit leader still hands their unit to one of its members with Transfer; in the console a Unit Manager names any member with Set leader.',
    ],
  },
  {
    date: '2026-12-15',
    title: 'Roles read the same wherever you manage them',
    items: [
      'A unit’s Roles page and the console’s Unit roles page now show each role the same way, with what it allows and who holds it, and edit it in the same form.',
      'Unit Managers grant and remove roles in the console; unit leaders grant them from a Marine’s row on the roster, as before.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Statistics is now By month, on Analysis',
    items: [
      'Your statistics moved into Analysis: choose By month beside Narrative, Bullets, Period over period and Full analysis. They are the same figures over the period you choose, with Export statistics beside them, and the menu has one entry fewer.',
      'Links and bookmarks to Statistics open By month. A Marine’s page keeps its Statistics tab for their leaders.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'The writing page says what it is for',
    items: [
      'Packages is now Write a JEPES or FITREP report, in the menu and at the top of the page. What you wrote there is unchanged, and searching for packages still finds it.',
      'Goals and your career plan each say how they differ and link to the other. A goal is measured, and a leader may assign one; a career plan step is done or not, and only you see it.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Arrange Today',
    items: [
      'Choose Arrange on Today to hide the panels you do not use and move the rest within their column, such as putting Your record and development first. Your arrangement follows you to every device.',
      'Unit Managers can set the layout for everyone in the Unit Instance on the new Dashboard layout page in the console, and Vantage Administrators can set one for the whole service. Yours comes first, and Arrange can go back to theirs at any time.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Your Unit Instance chooses which parts of Vantage it uses',
    items: [
      'Unit Managers can now turn parts of Vantage on or off for everyone in the Unit Instance on the new Modules page in the console: Correspondence, Projects, Error reports, Reference, Awards, Counseling, Duty, Training, Career plan, Goals and Readiness.',
      'A part that is off leaves the menu, search and Today. Nothing in it is deleted: what you recorded stays on your record and in your exports, and is back when it is turned on again.',
      'Vantage Administrators can choose the same for every Unit Instance that has not chosen its own, and put the menu’s groups in another order.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Your Unit Instance’s colours, and a larger text size',
    items: [
      'Unit Managers can now choose a palette, a density and a text size for everyone in the Unit Instance, and upload its mark, on the new Branding page in the console. The mark shows on the unit badge in the menu.',
      'Your own choices still come first. Settings, Appearance has a Follow option for each, which uses what your Unit Instance chose, and a new Large text size.',
      'Vantage Administrators can choose the same for the whole service. Its mark shows above the sign-in form.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'A sign-in message, and a welcome from your Unit Instance',
    items: [
      'Your Unit Managers can now write a welcome message for everyone in the Unit Instance. It shows at the top of Today; choose the X to hide it, and it comes back only if they change it.',
      'Vantage Administrators can put a standing message above the sign-in form, such as who the service is for and where to get help.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'The consoles list their pages in categories',
    items: [
      'Both consoles now group their pages under a few named categories, such as Configuration and Oversight, instead of one long list.',
      'On a phone, pick a category along the top, then the page under it.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'A demonstration instance, and people added to it in one step',
    items: [
      'Vantage Administrators can now make a demonstration instance from the Demonstration page: a Unit Instance of invented Marines, work and records, walled off from every other.',
      'Add people with a name and an email each, the access they get and how many days. Each gets an account and a temporary password, shown once with a Copy button, or keeps the account they already have.',
      'End someone’s access at any time, and it ends by itself on its date. Fresh copy starts the demonstration again from its invented data with the same people, and keeps the old one archived.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Change several settings at once',
    items: [
      'In the Unit Manager console and the Vantage Administrator console, a setting you type can now be saved as a draft, beside Save. Nothing changes until the drafts are published.',
      'While drafts wait, a bar at the top of the console says how many. Preview shows each beside what the setting holds now; Publish puts them all in force together, each kept in its history and the audit trail; Discard drops them.',
      'A draft is checked as soon as you make it, and if its setting changes before it is published, publishing waits until you draft it again or discard it.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Your today, wherever you are',
    items: [
      'With no time zone chosen in your profile, Vantage now counts your days where your device is, on every page and in every report and PDF. Work you log late in the evening no longer drops out of “this month” or the last 30 days because the unit’s clock had already turned to tomorrow.',
      'A time zone you choose in your profile decides your days everywhere, even on a device in another zone. The weekly email still follows the unit’s zone unless you choose one.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Put a setting back from its history',
    items: [
      'In the Unit Manager console and the Vantage Administrator console, a change in a setting’s history now offers Put back, to whoever may change that setting. It returns the setting to what it held before that change.',
      'Putting a value back is a change of its own: checked as if you had typed it, kept in the history with your name, and noted in the audit trail. A security control still needs a second Vantage Administrator’s approval, and announcements are edited or withdrawn where they are kept.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'A case’s diagnosis says how sure it is, and hears what you say',
    items: [
      'Every case’s diagnosis states its confidence, high, moderate or low, and why, and the kind of action the evidence supports next: research, reconciliation, a requisition amendment, an award modification, a document correction, more documentation, coordination or escalation.',
      'Two new parts: the supporting documents the correction needs, and what it reaches downstream in the ULO and commitment balances.',
      'Accept, reject or correct any recommendation from its row. The next case like it shows what people said, and a correction as a lead to check, never as policy. A Unit Manager can put a correction on file as the command’s SOP from Case guidance in the console.',
      'In the queue, the Stage column sorts in the order a case moves through, and “You hold” counts every case in the view, not only the page on screen.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'The Report library, in the new design',
    items: [
      'Each section of a report with a chart is headed by what the chart shows, such as “Reconciliation leads, with 9 of 19 (47%)”, on screen, printed and in the PDF.',
      'A report printed from the browser now looks like its PDF: the same frame, type, ruled tables and page numbers, and it prints clearly in black and white.',
    ],
  },
  {
    date: '2026-12-14',
    title: 'Annual Training stays in your input',
    items: [
      'The JEPES and FITREP writer no longer holds back work done during or for the reserve’s Annual Training, or training you taught, ran or tracked for others, or a duty such as victim advocate or antiterrorism officer. Only completing a required course yourself, such as Cyber Awareness, is held back, as the order says.',
    ],
  },
  {
    date: '2026-12-12',
    title: 'Report PDFs, redesigned',
    items: [
      'Every report PDF has a new design: the analysis, the Report library’s reports and the JEPES and FITREP input. Key figures up top, clean tables with totals, charts with the figure on each bar, and the handling line and page number on every page.',
      'The analysis opens on a cover with its contents, then an executive summary: the key figures, how each moved against the period before, and numbered takeaways. Each section is headed by a sentence that says what its figures show.',
      'Every term the analysis uses is explained once, in plain words, at its back. The Report analysis page lists the same takeaways as the PDF.',
      'They print as clearly in black and white: each part of a chart is its own shade of grey or a hatch, with its share printed above it, lines print solid, and nothing sits too near the edge of the page for an office printer.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'Every entry, and where it went',
    items: [
      'The narrative studio lists every entry of the period under Sources: in the text and in which sentence, left for want of room, left out by you, or held by a rule, with the rule.',
      'Leave an entry out, put one back, or keep one the writer left, from its row. An entry in the text opens its sentence.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'One statement, more than one way to say it',
    items: [
      'Select a sentence in the narrative studio to see its versions side by side: full or compact, and with the outcome first where that reads right ("Cleared the aged backlog by reconciling 30 ULOs" for "Reconciled 30 ULOs, clearing the aged backlog").',
      'Every version says the same work and the same figures. Choose one and the statement stays in your text in those words, and the PDFs print it.',
      'Writer’s choice gives the statement back. Leading one statement with its outcome also breaks up a run of sentences that open with the same verb.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'Different work behind one result, written as one statement',
    items: [
      'The narrative studio now offers groups: the research, corrections and reconciliations on the same ULOs read as one statement that closes on what came of them.',
      'Nothing is grouped until you say so. Each offer shows the statements it would stand in place of and any outcome it would leave out.',
      'Take a statement out of a group, add one, group any two statements from a sentence’s card, or put a group back apart. The PDFs print what you see.',
      'A group keeps every figure its statements give, and each one still traces to its entry.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'Every figure in your evaluation input, checked against your record',
    items: [
      'The narrative studio lists each figure in your text with the entry it comes from, or the entries it adds up.',
      'A figure you type that no entry gives is named. The PDF asks whether it is yours before it prints it.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'A case counts on the day it happened where you are',
    items: [
      'The financial report and the casework figures filed a case opened or resolved in the evening under the next day: it was missing from a period ending that day, and at a month’s end it fell into the next month.',
      'They now count each case on the day it was on your calendar, in your time zone if you have set one. The screen and the printed report agree.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'MARADMINs read for you',
    items: [
      'Where the MARADMIN feed is on, Vantage keeps each message’s text and reads it: what it is for in its own words, the deadlines and effective dates it sets, its references and its point of contact.',
      'A message that names your pay grade or your MOS is marked For you, and the list can show only those. Add your rank and MOS in Settings, Profile.',
      'A message that a later one cancels shows as cancelled, with what cancelled it. If you saved it, you are told.',
      'The weekly digest lists the week’s messages that name you apart from the rest, and the dates coming up in the messages you saved.',
      'The message on marines.mil is still the one that counts, and every message links to it.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'Easier to read, and less to read',
    items: [
      'Text across the app and both consoles is a size larger: 14px for reading, 13px in tables and forms.',
      'Pages say where you are once, in the bar at the top, and open with one sentence instead of a paragraph. A page with nothing on it yet starts with what to do, not a row of zeros.',
      'Training, Awards and Counseling each show their own figures, not one another’s.',
      'The trailer and the thirteen Field guide videos are recorded again, in the look the application has now.',
      'Activities names its Strength column, and an entry with no evaluation area offers the one its words read like: press it to tag the entry.',
      'Help opens with search, the way to each page and the tutorials, then one line per topic. A topic opens on its own page.',
      'Records lists five pages instead of eight: Timeline, Drafts and Contributions are now tabs of Records, Overview.',
      'Your profile, from the menu under your name: your rank, unit and billet, the months to your EAS, what your readiness stands on, your next career steps and what you recorded last.',
    ],
  },
  {
    date: '2026-12-11',
    title: 'Email in the new look',
    items: [
      'Password resets, invitations, sign-in details, team messages, the weekly digest and the other messages Vantage sends now look like the app: a white card on a quiet grey, warm grey text and a blue button.',
      'They still load nothing when opened, read as well in a dark inbox as a light one, and say the same words as before.',
    ],
  },
  {
    date: '2026-12-10',
    title: 'The app and both consoles in the new look',
    items: [
      'The app, the Unit Manager console, the Vantage Administrator console and the sign-in page now look like the new public pages: white pages, a quiet grey sidebar, one blue for what you can do, and the same typeface throughout.',
      'Light and dark, density and every colour choice under Settings, Appearance work as before. Printed reports and the counseling worksheet are unchanged.',
    ],
  },
  {
    date: '2026-12-10',
    title: 'A new mark, and new public pages',
    items: [
      'Vantage has a new mark: a V with a blue sight at its centre, on the sign-in page, in the app, on every PDF and as the browser icon.',
      'The public home page and the Security, Privacy, Accessibility and What’s new pages have a new design. The home page shows the main screens on sample data you can click, and every page follows your device’s light or dark setting.',
    ],
  },
  {
    date: '2026-12-09',
    title: 'The 2-Way UMT as validated, three new procedures, and a second person to resolve',
    items: [
      'The 2-Way UMT procedure is now a validated workflow, checked by a serving Financial Management Resource Analyst. The funding call is made on the figures: funding is sufficient only when the requisition’s unobligated balance covers the increase. Every invoice billed counts, and one not yet posted is flagged pending. Only a PASSED funds check lets you submit. A UMT is cleared when the payment shows matched in DAI and the line is gone from the next UMT report. A case begun on an earlier version keeps it.',
      'Whoever verified a case’s outcome no longer resolves it as well: someone else who may resolve work checks it and closes it. A Unit Manager can turn this off in the console, and a case resolved by the person who verified it says so.',
      'Three new procedures: de-obligating an amount no longer needed, a partly liquidated obligation, and closing out an award, with the excess worked out for you.',
      'The Reference defines an unliquidated obligation (UDOU, DOU and OTO are ULOs; an open commitment never is), shows each of the book’s purchase thresholds beside today’s figure and its source, and spells out DTR as the Daily Transaction Report.',
    ],
  },
  {
    date: '2026-12-09',
    title: 'PDFs a screen reader can follow, and tighter rules on what leaves Vantage',
    items: [
      'Every PDF is tagged for screen readers, keeps its text inside its boxes, and carries its handling marking on every page. Messages on the screen are no longer printed with the page.',
      'A counseling can be printed or downloaded by its Marine, its counselor and whoever may open that Marine’s records. Anyone else who may read it reads it in Vantage.',
      'A move to another billet with the same title is now in a Marine’s history, a Marine’s timezone is theirs alone to set, and the Unit Instance structure file leaves out EDIPIs and sign-in details.',
      'Giving up a role tells the other Leads, and when someone else ends a role, its holder is told too.',
    ],
  },
  {
    date: '2026-12-06',
    title: 'Every Field guide video made again',
    items: [
      'The thirteen Field guide videos are recorded again on today’s screens, as step-by-step tutorials that name each step and move in on what to look at.',
      'Setting up Vantage, Retention and privacy and Your first week now show the Unit Manager console. The trailer is cut in the same style.',
    ],
  },
  {
    date: '2026-12-05',
    title: 'A new trailer, and captions on every video',
    items: [
      'The trailer shows today’s screens, over a new orchestral score.',
      'Every video has English captions (turn them on in the player) and plays at one loudness.',
    ],
  },
  {
    date: '2026-11-30',
    title: 'Today lists what needs you in one order, and a new public page',
    items: [
      'Needs you, on Today, puts everything waiting on you in one list: what is overdue, then questions and reviews asked of you, then what is due soon, then the work and tasks you hold, then drafts you started. A leader’s Today opens on their section’s figures.',
      'Duty returned to you for a correction, a goal closing, a career step falling due and a request of yours nobody can answer any more are on the same list, each linked to where you deal with it.',
      'Log activity is at the top of every page and in the bar at the foot of a phone, so Today no longer repeats it.',
      'The public page says what Vantage is, who uses it and how a person gets access through their command, with the security, privacy and accessibility pages and answers to common questions. It follows your device’s light or dark setting.',
      'The Accessibility page now says the videos have no caption track yet; their words are written on screen and listed beside each player.',
    ],
  },
  {
    date: '2026-11-30',
    title: 'Trends on the console homes, saved job runs and a Database page',
    items: [
      'Both console homes show trends: sign-ins, audit trail entries, members and storage day by day over 30 or 90 days, as a chart or a table. Today matches the tile beside it.',
      'Recent activity on each home lists the newest entries of the audit trail you read, with every EDIPI left out.',
      'Jobs, in the Vantage Administrator console, keeps every scheduled job’s runs with what each did. Vantage Administrators can run most jobs now; jobs that remove records run only on their schedule.',
      'Database brings together the database’s size and how it grew, backups and restore drills, upkeep with Run upkeep now, the database tasks, the schema and each upgrade. It restores nothing and takes no commands.',
    ],
  },
  {
    date: '2026-11-29',
    title: 'Announcements on time, and settings with their history',
    items: [
      'Announcements now have a start and an end. They appear and go at those times on pages already open, in the app, in both consoles and on the sign-in page.',
      'Lead Unit Managers and Unit Managers post announcements to their own Unit Instance. Only its members and its console roles see them.',
      'Maintenance can be scheduled ahead. Everyone is told in advance, Vantage closes at the start and opens again at the planned end.',
      'Console settings are changed in place, and each shows who changed it last. History lists every change with the value before and after.',
      'Vantage Administrators can lower limits such as file sizes and AI budgets below what the deployment allows, never above it. Session and sign-in controls take a second Vantage Administrator.',
    ],
  },
  {
    date: '2026-11-28',
    title: 'Console homes you arrange',
    items: [
      'The first page of the Vantage Administrator console shows each Unit Instance as a tile: its people, who is active now, its storage, its feed, disposition and backup, and anything that needs attention. Operations on a tile opens its full operations.',
      'The first page of the Unit Manager console shows your Unit Instance the same way, with what waits on you there. Each count opens its page.',
      'Waiting on you lists what your roles make yours to answer, such as a Vantage access request or a credential change for a second person to approve, with a link to where you answer it.',
      'Both pages keep their figures current every 30 seconds while open. If your confirmation runs out, the page pauses and asks only when you choose Resume.',
      'Arrange moves, pins and hides tiles. Your layout is kept with your account, on any device and after you sign out. Standard layout puts it back.',
    ],
  },
  {
    date: '2026-11-27',
    title: 'Statistics for each Marine',
    items: [
      'Reports & Analytics → Statistics shows your own record over the period you choose: entries and outcomes, duty, training and awards, counseling, and what you added in Vantage, month by month. Private entries are included, and only you see them.',
      'A Marine’s page has a Statistics tab. It counts what they shared with your units in one Unit Instance, the same figures their Analysis and the Duty report give, and each look is logged in those units’ access logs.',
      'Export statistics takes the Statistics report as a PDF, or as a spreadsheet, workbook or data file where you may export.',
      'Statistics are one Marine’s own history: nobody is ranked, scored or compared.',
    ],
  },
  {
    date: '2026-11-26',
    title: 'A Marine’s Analysis from their page, and your own activity',
    items: [
      'On a Marine’s page, Analysis opens their Analysis. For the period you choose, it counts what they shared with your units in one Unit Instance, the units their page lists for that instance, and says which units it was drawn from. Private entries are never included.',
      'A leader no longer sees another Marine’s average entry strength. Each entry still shows its own score.',
      'Settings → Your activity lists what you did in Vantage and what happened on your account, such as a failed sign-in, newest first. Filter it by category, action and dates.',
      'In a unit’s access log and the console audit trails, the filter beside a name shows only that person’s entries, and a Marine’s page opens its unit’s access log narrowed to them.',
      'Who has looked at your record shows only the last four digits of an EDIPI.',
    ],
  },
  {
    date: '2026-11-26',
    title: 'Team messages stay in Vantage, and can carry files',
    items: [
      'A message you send from Email the team is kept for 180 days on a page of its own. Each Marine’s notice and the email’s Read it in Vantage open it. Only you and the Marines it went to can open it.',
      'Add up to five files to a message: PDF, JPEG, PNG, TXT or CSV. They go to each Marine as attachments to the email, and stay on the message’s page.',
      'Files go only once each is scanned clean, every address on the message is on your deployment’s allowed domains, and the mail relay takes TLS. If not, nothing is sent, and the dialog says why and keeps what you wrote.',
      'You confirm that files cannot be withdrawn once sent. Each file is recorded by name, size and SHA-256, and each Marine it went to.',
    ],
  },
  {
    date: '2026-11-24',
    title: 'Vantage email in dress blues, and only to the domains your deployment names',
    items: [
      'Every email Vantage sends wears the app’s dress blues: the navy masthead with its gold and scarlet piping, a white card and a cobalt button. It reads as well in a dark inbox, where a red or amber figure in the weekly digest now stays red or amber.',
      'Nothing is loaded when you open one, not even a logo, so opening it tells nobody you read it.',
      'Team messages and the weekly digest carry your deployment’s handling marking at the top and the foot.',
      'Where your deployment limits the domains Vantage emails, an address at another domain is not emailed, and each time is recorded. Changing your address to one says so on the field; an invitation is still made for you to hand over; a message to your team shows how many get it in Vantage only.',
    ],
  },
  {
    date: '2026-11-24',
    title: 'Your fitness reports on Readiness, with where each one stands',
    items: [
      'Add the fitness reports you received, copied from your Master Brief Sheet: the period, occasion, grade, your RS, the fourteen marks or the RPT Avg, and the RS Avg, RS High and report counts. Readiness works each one the published way and shows its report average, where it sits against the RS Avg and RS High, its relative value and third, and the working. Your MBS is still the record.',
      'A report whose RS has written fewer than three on the grade shows no relative value, and so does an end of service, not observed, extended or academic report.',
      'The coming report shows what an average or a set of marks would be valued at in an RS profile, how your earlier reports there would move, and the lowest average for each third. Nothing there is saved.',
      'Evidence strength replaces attribute coverage: each attribute your RS marks is Strong, Some, Thin or None, from how strong the entries in the coming report’s period are, with the strongest named.',
      'Your reports are yours alone. Share one and a leader who can open your readiness sees it and its standing, and each time they open your reports it is recorded.',
    ],
  },
  {
    date: '2026-11-24',
    title: 'A JEPES estimate on Readiness, from the order’s own tables',
    items: [
      'Readiness works the MCO 1616.1 worksheet on the figures you enter and shows your estimate out of 1,000, each pillar’s points, and for every line the value the table gives it and where the table is. A blank figure counts as its whole range until you enter it, and with no rank set the lines that differ by grade are ranges too. Your score of record is still the one on MOL.',
      'New figures to enter, as MOL and MCTIMS show them: your rifle score, whether you are a certified instructor at your belt, associate degrees, off-duty courses in service and in grade, MOS qualification points, the bonus schools and recruiting referrals who enlisted.',
      'What if lets you try other figures and see what they do, without saving them. Where the points are ranks each next step by the points it adds, with Try it to see the step in the what-if.',
      'A leader who can open your readiness sees the same estimate on your page, and each time they open it is recorded.',
    ],
  },
  {
    date: '2026-11-23',
    title: 'One grade for your narrative, and Readiness reads your marks as entered',
    items: [
      'The Reviewer grades the narrative on one scale whether or not you edit it. Pressing Edit text no longer changes the grade: a sentence you leave as written keeps its grade, and one you type or change is read from its words. Numbering the list, renaming a heading or breaking a line by hand changes nothing. Density and Length wait while your edit stands, as Format and Spell out do.',
      'Each part of the grade says which field of your entries it read, such as Result or JEPES area, and what would raise it, with the points.',
      'Readiness compares only the command marks you entered, so a blank mark is no longer read as 0.0, and a mark left as spaces is saved blank. PME set to None now reads None, with the PME for your grade to finish or enroll in. A project’s progress or a goal’s current value left blank saves as 0.',
    ],
  },
  {
    date: '2026-11-22',
    title: 'A confirmation before unit changes, and files marked when they were not scanned',
    items: [
      'A Unit Manager changing a unit, its people, roles, invitations or join codes from the unit pages is asked to confirm it is them first, as the Unit Manager console asks. A Unit Leader changing their own unit is not asked, unless the change ends a Unit Manager role, theirs too, or moves the unit under one they do not lead.',
      'A file kept without a malware scan says Not scanned beside its name, and one added before Vantage kept scan results says No scan on record.',
      'What you do to something you keep private, an entry, a contact, a thread or a report draft, is no longer listed in your unit’s access log, and when you last signed in is shown only to you and to the leaders who manage you.',
    ],
  },
  {
    date: '2026-11-22',
    title: 'Your own dates on the dashboard, Workload, Your record, the Timeline and Report Studio',
    items: [
      'Window on the Unit dashboard and Workload, and Reporting window on Your record, now have Custom dates. Last year, 12 months and the other choices open on the same days as before, and the links you already have still work.',
      'The Timeline uses the same Period choice as Records: All time, the usual periods, or Custom dates. A link with two dates opens on them.',
      'In Report Studio, a new report can cover custom dates, up to 731 days, and covers exactly the days you set.',
      'Export unit data on the Unit dashboard offers These dates, which holds only the shared work in the window on screen, or Every date, which holds everything, as it always did. Print or file and the Command brief use the window on screen.',
      'Workload keeps its window in the page’s address, so a reload or a link opens on the same days.',
    ],
  },
  {
    date: '2026-11-20',
    title: 'Choose your own dates',
    items: [
      'Period now has Custom dates on Records, Analysis, the Report library, Duty and Today. Choose it, then set From and To; the page uses both days as soon as they are set, and the Report library uses them when you run the report.',
      'Exports, the report and analysis PDFs, and Print or file use the same days. Period over period now compares the days you chose, and an activities export for All time with dates set exports those dates.',
      'A range is up to 731 days, both ends counted. A day that does not exist, such as 30 February, or a last day before the first, is named at its field instead of being read some other way.',
      'The dates stay in the page’s address, so a reload, a bookmark or a link opens on the same days. The Timeline and the audit trails now ask for both days before they narrow the list.',
    ],
  },
  {
    date: '2026-11-18',
    title: 'A trailer of the finished product',
    items: [
      'Help → Field guide, under Starting out, now opens with a trailer: under two minutes on the Marine dashboard, Personnel, Records, Duty, Training, financial workflows, error analysis, case guidance, Reports and Analytics, recorded in the current look on synthetic demo data.',
      'It has no narration. Everything it says is on screen, and What the video says, under the player, lists each line in order. Every other Field guide video now lists its lines the same way.',
      'The one-minute video and the tour are gone: they showed an earlier look and an earlier Vantage. The other Field guide videos stay as they were.',
      'The synthetic demo now has duty to score: the section has the standard duty types and a published scoring policy.',
    ],
  },
  {
    date: '2026-11-17',
    title: 'Short tutorials, one task each, where you do the task',
    items: [
      'Twelve tutorials: Getting started, Logging work, Personnel, Import and export, Error reports, Case diagnosis, Duty, Training, Certificates, Counselings, Reports and Analytics. Each takes three to six steps.',
      'A page whose task has a tutorial names it in a line under its title. Every tutorial is also in Help → Field guide, under Tutorials, and in search (⌘K or Ctrl+K).',
      'A tutorial opens at the foot of the screen and leaves the page usable, so you do each step as you read it. Go to takes you to the step’s page, and Show me points out the button it is about.',
      'It stays open as you move between pages, and one you finish is marked as finished on every device. Settings → Appearance turns off the line under titles.',
      'Help answers were brought up to date with how Vantage works now.',
    ],
  },
  {
    date: '2026-11-17',
    title: 'A new look: dress blues',
    items: [
      'The menu, the top bar and each page’s heading now stand on navy, with gold marking the page you are on and a gold and scarlet stripe under the heading. Page titles are set in a book serif, like the head of an official document.',
      'Cards and buttons are square-cut and flat, on a warm paper background, in light and dark.',
      'Scarlet is kept for what needs you: Log activity and unread notices. Every colour setting in Settings → Appearance still works, in its own colours.',
      'Nothing moved: every page, button and shortcut is where it was.',
    ],
  },
  {
    date: '2026-11-17',
    title: 'Counselings print on the COUNSELING WORKSHEET itself, with your EDIPI',
    items: [
      'Print and the PDF are now the actual COUNSELING WORKSHEET, sections A to G, rather than a look-alike. Its headings are upright white on black, and each Vantage field sits in its box.',
      'The PDF is fillable: type into any box Vantage left blank, such as date of rank or billet MOS, and sign it there.',
      'Each EDIPI box prints that person’s EDIPI from their own profile. If yours is missing, Vantage asks for it once and saves it to your profile; you can also add or change it in Settings → Profile. Nobody else can set it, and it is never used to sign in.',
      'A counselor typed in by hand, such as “Sgt Juandiego, Luis”, prints with the rank in the Rank box.',
    ],
  },
  {
    date: '2026-11-15',
    title: 'Ask one person a question or for a review, on the record it is about, and choose what you are told',
    items: [
      'On a record’s Discussion, or on a work case, choose Ask a question or Ask for review and name the one person you are asking. Only they answer it, and you can withdraw it while it is open. A review comes back as Looks right, or as Needs changes with what to change.',
      'Notifications, from See all under the bell, lists your notices by group. Asked of you holds what waits on your answer, and You asked what you are waiting on; Today shows both.',
      'A notice says what happened, who did it and on which record, and never quotes what anyone wrote: that stays on the record. It names the record as it is called when you open your notices, and one about a record you can no longer open is not shown.',
      'New comments on one record make one notice, such as “3 new comments”, until you open it.',
      'Settings → Notifications turns off Discussion, Work updates and Announcements if they are more than you need. Questions asked of you, decisions on your records, mentions and security notices always arrive. The weekly digest is there too.',
      'A work case sent back from Verification required for correction says what needs correcting, and its holder is told.',
      'Assigning a task or a goal to someone else takes a note for them, kept on the record where they read it.',
      'A reviewer can approve a duty with a note. Its Marine reads it on the duty.',
    ],
  },
  {
    date: '2026-11-14',
    title: 'Save a form as a draft and finish it later, and find every draft in one place',
    items: [
      'A new goal, award, training entry or task, an award recommendation for one of your Marines, and a change to a Marine’s billet or assignment each have Save draft. Only you can see a draft. Nothing counts it, and nobody is told of it, until you add it.',
      'Closing one of those forms with text in it asks first: keep editing, let it go, or save it as a draft.',
      'Each page lists your drafts of its kind above its list. Records → Drafts lists every draft you have: saved forms, entries drawn from your work, counselings you have not finalized, report packages and correspondence you have not sent. Each opens where you finish it, and says who else can read it.',
      'A saved form is kept 90 days after you last save it. One a leader can no longer send, because they no longer lead that Marine, stays theirs to read and discard.',
      'Today shows your newest drafts, and the menu counts the ones waiting on you.',
    ],
  },
  {
    date: '2026-11-14',
    title: 'The Unit dashboard answers questions about casework, duty, training and the roster',
    items: [
      'Open Reports & Analytics → Unit dashboard and choose Casework, Duty, Training or Personnel. Output shows what it always did.',
      'Each chart is headed by the question it answers, such as how long the open cases have been open or who is carrying the duty load, with a sentence that gives the answer.',
      'Select any bar, column or figure to see the records it counts, and open each one. The list adds up to the figure.',
      'Choose Table on a chart to read the same figures as a table. A printed chart carries its table.',
      'Names show only where you may open Marines’ records in that unit; otherwise figures are by unit.',
      'Printed reports now say which table each chart comes from, and show months and weeks as columns.',
    ],
  },
  {
    date: '2026-11-13',
    title: 'Counselings are drafted, finalized and amended, and print as a NAVMC 2795 worksheet',
    items: [
      'Write a counseling from a Marine’s page and save it as a draft only you see. Share it with the Marine for review when you want their eyes on it; they read it and answer in its comments.',
      'Finalize it when it is done: it needs the date of the session. The Marine is then asked to acknowledge it, which means they read it, not that they agree.',
      'A final counseling changes only by amendment. Say what changed and why; what it said before is kept in its amendment history, and the Marine acknowledges the amended text.',
      'Open a counseling and choose Worksheet to preview it in the layout of NAVMC 2795 Appendix A, Print to print it, or Download → As a worksheet (PDF). It never shows an SSN.',
      'Counselings written before today are final as they were, and your own notes of a counseling stay yours to edit.',
    ],
  },
  {
    date: '2026-11-11',
    title: 'Training holds its evidence',
    items: [
      'Open a training from Training & Development → Training and choose Add evidence: the certificate, the transcript, the completion or qualification document, or the roster. Say what the file is, and add a line on what it shows if you like.',
      'Each file shows its type, its name, who added it and when. Whoever may edit the training corrects what a file is or its description; the file itself is removed and added again, never changed.',
      'Whoever can open a training can open its evidence, and nobody else; a file you added yourself stays in your own download. A leader who reads your unit’s shared records opens a shared training from your page; opening someone else’s evidence is logged.',
      'The training list shows how many files each training holds, so one without evidence stands out.',
      'Evidence keeps its type and description in your downloads, comes back with them when you import, and follows an entry you move to Training.',
      'A file must be a PDF, JPEG, PNG, TXT or CSV within the size limit, and Vantage checks that its contents match. Removing one asks you to confirm.',
    ],
  },
  {
    date: '2026-11-10',
    title: 'Duty is reviewed, and counts at its approved points',
    items: [
      'A reviewer approves, returns or rejects each duty. Returning or rejecting says why, and you read the reason on the duty.',
      'A returned duty goes back for review when you save your correction. Open it from Records → Duty and choose Correct it.',
      'Every duty shows two figures: calculated points, from your Unit Instance’s scoring, and approved points, which are what count. Nothing counts until it is approved.',
      'Reviewers find the duty waiting for them under To review on the Duty page, the longest-waiting first. SNCOs and SNCOICs review duty by default; a Unit Manager or unit leader can give Review duty to any role.',
      'Approved points apart from the calculated ones take the Override duty points permission and a written reason. The duty shows who set them and why.',
      'Nobody decides their own duty by reviewing it. Approving your own takes a role that names Approve own duty, which someone else has to grant; no standard role has it, and leading a unit does not include it. A role names it when the role is made: it cannot be added to a role that already exists.',
      'A decision can be reopened by a reviewer, with a reason. Every decision stays in the duty’s review history, and a new scoring version never changes points already calculated or approved.',
    ],
  },
  {
    date: '2026-11-09',
    title: 'Duty has a record of its own',
    items: [
      'Records → Duty records each duty you stood: its duty type, unit, location, and when it began and ended, to the minute. Vantage works out its hours, duty days, overnight and weekend, and the points your Unit Instance’s scoring gives it, before you save.',
      'Each duty keeps the scoring version in force on its first day. A later version never changes the points of duty already recorded.',
      'Duty is submitted for review and counts once a reviewer approves it. Once approved or rejected it stays as it was decided.',
      'A leader who counsels a Marine records duty for them from the Marine’s page; the Marine is told, and only the leader or a records manager changes it.',
      'An activity you once logged as duty is offered on the Duty page to record as duty, with its type and times. Nothing moves unless you choose it, and the move can be undone.',
      'Duty imports and exports with your records, and the Duty report lists the duty stood in a period with its hours and points.',
    ],
  },
  {
    date: '2026-11-02',
    title: 'Every case diagnosed, every source shown',
    items: [
      'A case now opens with its diagnosis: issue type, probable cause, missing information, research, systems to inspect, calculations, corrective action, approvals, verification and resolution criteria. Rules write it, never AI.',
      'Each statement says how it is known: a known fact with where it came from, a derived value with the arithmetic, a recommendation with its source and rank, an unknown, or a decision for a person.',
      'Unit Managers put the command’s approved SOPs and validated SME workflows on file in the console (Case guidance). They rank above the training reference in every diagnosis they speak to.',
      'A unit leader can hold up a resolved, verified case as an example for the next one like it, if they did not resolve it themselves.',
      'The queue and the import preview say what each case reads as.',
      'When an import picked a case’s procedure from the words on the row alone, the case asks you to confirm it, or to choose the one that fits, before the diagnosis builds on it.',
    ],
  },
  {
    date: '2026-10-29',
    title: 'Error reports, compared report to report',
    items: [
      'Work → Error reports files the ULO, OCMT, UMT, invoices-on-hold and sync-error reports your unit is sent, from a CSV or an Excel workbook. Say which column identifies an error and which statuses mean closed; the next report of the kind is set up the same way.',
      'Each report is kept exactly as it stood on its day. One filed in error is withdrawn with a reason and stays listed.',
      'Any two reports of a kind compare: what is new, still open, reopened or resolved, what changed amount, owner or status, with the resolution rate, value resolved, ages, and the errors that keep coming back or never leave, by error type, unit and Marine.',
      'Every figure opens the rows behind it, with the file and row each came from. The Report library prints the comparison or takes it as a file.',
    ],
  },
  {
    date: '2026-10-29',
    title: 'Reports you can print and file',
    items: [
      'Reports & Analytics → Report library holds every report: Individual performance, Unit performance, Personnel, Duty, Training, Financial KPI, Error report, Workload, Activity, Leadership, and Custom, where you choose the records, columns, grouping and order.',
      'Choose whom a report is about, yourself, a Marine you lead or a unit, and its filters; see it; print it on a page laid out for paper, with nothing of the app around it; or take it as a PDF, a CSV, an Excel workbook or JSON.',
      'Every report says what it is, whom it is about, the period, the filters and when it was made, on screen, on paper and in every file. A table’s header repeats on each printed page.',
      'The Training report checks each Marine’s shared training against the unit’s training requirements: met, due again within 60 days, past due, or no record.',
      'Save a report’s choices to run it again, or share them with a unit. The records are read fresh each time, with the authority of whoever runs it.',
    ],
  },
  {
    date: '2026-10-28',
    title: 'Import and export that keep each record what it is',
    items: [
      'Import records, in Settings → Your data, reads a Vantage export, an Excel workbook or a CSV. Before anything is saved it shows what each row is, where it goes, what looks like something you already have, and what needs a fix. Awards come in as awards, training as training, counselings as counselings.',
      'Fix a date, leave a row out, or say what a row really is, right on the review. An entry that reads like an award stays an activity unless you choose to import it as one. Duty rows are listed and left out.',
      'An import can be undone once, from its results or from Recent imports.',
      'Export everything, or only the categories you choose, as an Excel workbook with a sheet each, a Vantage file, a ZIP with your files, or one category as a CSV. Training, Awards and Counseling export their own, and any record downloads from its own page.',
    ],
  },
  {
    date: '2026-10-24',
    title: 'Start and end dates',
    items: [
      'Activities and training now take an end date when they ran longer than a day, a start and end time if you want them (type 0800 or 08:00), and Ongoing for work you have begun and not finished.',
      'An award can name when the period it recognizes began, beside the award date.',
      'Vantage refuses anything that ends before it starts, and says which date to fix.',
      'Reports, analysis, the dashboard and your record lists include an entry in every period it overlaps, once each, with its dates shown beside it. A spreadsheet import and export carry End Date, Start Time, End Time and Ongoing.',
    ],
  },
  {
    date: '2026-10-22',
    title: 'Personnel records',
    items: [
      'A Marine’s page now opens on their personnel record: each assignment with its billet and dates, their team, supervisor and check-in, the leadership chain above them, their responsibilities and roles, and a history of what changed, by whom and why.',
      'Leaders who manage members set a billet from the unit’s billet list, the assignment’s start and end, a supervisor and a check-in date from Personnel → Roster, one Marine at a time or several at once. A change to several is previewed first and made only if every one of them can be.',
      'The roster filters to Marines with no supervisor, no billet, or an assignment ending within 90 days, and is a list on a phone.',
      'Settings links to your own personnel record. Nobody changes their own supervisor, dates or responsibilities; a leader does.',
    ],
  },
  {
    date: '2026-10-19',
    title: 'A menu that says where things are',
    items: [
      'The menu is now Today, Work, Records, Personnel, Training & Development, Reports & Analytics and Administration, with Help and Settings at the foot. Awards and Counseling sit under Records; Training, your career plan, Goals, Readiness and MARADMINs under Training & Development.',
      'Nothing moved address: a saved link or bookmark opens the same page, now under its new heading. The keyboard shortcuts carry over, with C now opening Training & Development, T Personnel and H Help; A is new, for Administration. K, which opened Knowledge, is gone, since Reference (F), MARADMINs (M) and Help (H) each keep their own letter.',
      'Each page is headed with the name it has in the menu, and the same action has the same name everywhere: Log activity, New …, Import … and Export ….',
      'Help starts with “Find your way”: what Vantage is, and where to go to record, import, export, see your performance or log a duty.',
      'On Activities, search and the period stay in view, and the other filters fold behind one Filters button that counts the ones set.',
    ],
  },
  {
    date: '2026-10-08',
    title: 'Scheduled maintenance',
    items: [
      'When Vantage is closed for maintenance, the sign-in page and anything you try to do show the Vantage team’s message and, when they have set one, when it is expected to end.',
    ],
  },
  {
    date: '2026-10-08',
    title: 'Unit Managers and Vantage Administrators',
    items: [
      'The people who run your Unit Instance are its Unit Managers. A Lead Unit Manager also decides who holds those roles and whether Vantage support must ask before looking. The console they use is now the Unit Manager console.',
      'Vantage staff are Vantage Administrators, Vantage Support and Vantage Auditors, and their console is the Vantage Administrator console. None of them reads your records by holding that role.',
      'Nobody gives themselves more reach. A Unit Manager cannot grant themselves a role that reads Marines’ records, name themselves a unit’s leader, or join with their own code for such a role: another Unit Manager or the chain of command does it, and the audit trail shows who.',
      'A Vantage Administrator never names themselves your Unit Instance’s Lead Unit Manager, and a Unit Instance role lasts only while its holder belongs to a unit of it.',
    ],
  },
  {
    date: '2026-10-08',
    title: 'One account through every transfer',
    items: [
      'When you transfer, your new command invites the email address you already use. Sign in and accept it, and you join with your own account: your record, private entries, career plan and history come with you.',
      'The Roles tab on your page in Team shows every unit you have belonged to and when, with your billets and primary unit. Leaders see the part inside their own command, never where else you served.',
      'If your CAC is linked, Confirm with your CAC works wherever Vantage asks you to confirm it is you, so accounts made from a card or the roster no longer need a password for that.',
      'Once your card has signed you in, its link to your account is yours: your command cannot move it. Vantage support corrects it if your card is reissued, and you are told whenever it changes.',
      'If you serve in two commands, your profile is kept by the one that holds your primary unit, and only Vantage support or your own reset link unlocks your account.',
    ],
  },
  {
    date: '2026-10-07',
    title: 'Unit Instances, and who can do what',
    items: [
      'Your command on Vantage is a Unit Instance: its units, people, roster feed, retention and audit trail are its own, kept apart from every other command’s.',
      'Your account is yours, not your command’s. It moves with you, and your private entries, career plan and export stay with it.',
      'The Unit Manager console runs one Unit Instance at a time, for its Lead Unit Managers and Unit Managers: people and roles, units and leaders, the personnel feed, retention and holds. Its roles manage the structure; they do not read anyone’s records.',
      'Vantage staff have a console of their own, the Vantage Administrator console. They see your Unit Instance as a name and its counts, and look inside only when your Lead Unit Managers approve it: read-only, for a few hours, and in your audit trail.',
      'A role can be granted until a date, for an acting billet or a leave period, and it ends on its own.',
      '“Why can they?” on a Marine’s Roles tab, and in the Unit Manager console, names every grant behind what someone can do: the role and where it was granted, the chain of command, leadership, and Unit Instance administration.',
      'A forgotten password or a lost authenticator is now Vantage support’s to reset (Need help? on the sign-in page), because an account can belong to more than one Unit Instance.',
      'Vantage is being readied to run on the Marine Corps Enterprise Network. There, it has no public website, shows the DoD notice before sign-in, and accounts come from an invitation, the personnel roster or a CAC rather than signing up.',
      'If you serve in two commands, you work in both, and neither sees the other. Nobody can move a Marine, a record, a project, a contact, a report or an imported sheet from one command into the other, and a Marine joins a new command by invitation rather than being pulled in.',
    ],
  },
  {
    date: '2026-10-05',
    title: 'FITREP and fixes',
    items: [
      'FITREP input follows the MRO worksheet: a Section C draft of dash bullets with no headings, as Section C reads, and the worksheet’s PME and Other blocks beside it, each with its own Copy.',
      'Each entry is read for the FITREP attribute it gives your reporting senior evidence for, and Readiness reads it the same way, so the coverage and the draft agree. Select a sentence to see its attribute.',
      'JEPES command input you submitted, and FITREPs you wrote, land under Section H: Fulfillment of Evaluation Responsibilities.',
      'Readiness no longer tells everyone to complete resident PME. It asks for your PME status, and tells a Sergeant with distance PME what else MARADMIN 630/24 requires.',
      'Readiness puts the sections with no evidence on one card, says what evidence for each missing attribute looks like, and offers your annual period end date where a MARADMIN confirms it.',
      'The demo’s section lead has a FITREP record of their own to explore.',
      'A personnel extract that lists a Marine for the first time, already separated, turns off their account (within the mass-separation guard).',
      'An import keyed by a document number no longer overwrites a case that came from a different report. The import wizard can key a sheet by two columns.',
    ],
  },
  {
    date: '2026-10-04',
    title: 'Everyday use',
    items: [
      'A new narrative writer: JEPES input in MCO 1616.1’s own form (a dash, a past-tense verb, the number, the result) under the three command input lines, and FITREP input as a Section C draft.',
      'Select any sentence to see the entries it came from and why it made the cut; keep it, leave it out, or ask for another wording.',
      'A reviewer grades the narrative out of 100 and says what would make it stronger, and what each point rests on: an order, guidance or style.',
      'Credit from your case histories (documents researched, outcomes verified, cases resolved) is written in, and required annual training is held back, as the order says.',
      'Quick Log shows your entry as the narrative will write it, and coaches it as you type. Duplicates, unfinished work and old awards are held out of the input.',
      'Pages open on the last 12 months, so 1 October no longer reads as if nobody had done anything. A period you chose still wins.',
      'On a phone, Today, Work, a log button and your Record sit at the bottom where a thumb reaches. If you lead a team, Team takes the Record’s place.',
      'Due dates say how long: “tomorrow”, “in 4 days”, “1 day overdue”.',
      '⌘K switches the theme, lists the shortcuts, imports activities and downloads your record as a PDF.',
      'Undo after you log an activity, and after you delete a task, project, goal, training, award or counseling.',
      'Today’s cards read “Dollars reconciled” and “Hours logged”, and reminders say how many: “3 readiness fields incomplete”.',
      'On a phone, the Activities filters fold behind one button and the demo banner takes one line.',
      'Packages explain themselves, in four steps beside the list.',
      'Settings names time zones by place: “New York · EDT”, “Okinawa / Tokyo”.',
      'Goals say whether they are on pace for the time gone, with a tick on the bar where an even pace would be.',
      'Tasks show who set them and who holds them by name, titles take two lines on a phone, and due dates say “tomorrow”.',
      'Goal cards read “21 of 30 UMTs”; project cards say “2 of 5 tasks done” and open from their title.',
      'On a phone, the Team roster is a list you can read, with each Marine’s billet, roles and controls in reach.',
      'Dates and times read one way everywhere: “05 Sep 26”, “28 Sep 26 1432”.',
      'Quick Log fills in the outcome when your sentence ends with one: “…, all cleared on the next report”.',
      'On an entry’s page, each thing it is missing opens Edit.',
      'Each package section prompts for what it asks.',
    ],
  },
  {
    date: '2026-10-03',
    title: 'Fixes and trust',
    items: [
      'FITREP packages count Quick Log entries again. They had been filed under “Unassigned”.',
      'Quick Log reads “Sep 30”, “last Friday”, “$1.2 million” and “3/4 of the backlog” the way you meant them.',
      'A Marine listed again in the next personnel extract has their account turned back on.',
      'An amount typed with commas on a case (“1,118.38”) is saved.',
      'Goal and FITREP countdowns are no longer a day off in the evening.',
      'Security fixes to sign-in, uploads and goals. The new Security page says how to report anything else.',
      'Security, privacy and accessibility pages, linked from sign-in.',
    ],
  },
];

export const LATEST_CHANGE = CHANGES[0].date;

/**
 * Each entry's anchor on the public changes page: its day, with a count after it for a later entry on the same day. The
 * newest of a day keeps the plain anchor, so a link to a day still lands on it, and no two sections share an id.
 */
export const CHANGE_IDS: string[] = CHANGES.map((change, i) => {
  const before = CHANGES.slice(0, i).filter((c) => c.date === change.date).length;
  return `changes-${change.date}${before ? `-${before + 1}` : ''}`;
});
