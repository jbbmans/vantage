import { type ManualChapter } from '../model.ts';

export const DASHBOARDS: ManualChapter = {
  id: 'dashboards',
  number: 12,
  title: 'Using administrative dashboards',
  readers: ['nco', 'snco', 'unitOwner', 'administrator', 'leader'],
  summary: 'The dashboards leaders and administrators run their units and Vantage from: the Personnel overview and workload, the unit’s access log, the Unit Manager console and the Vantage Administrator console, and who sees each.',
  sections: [
    {
      id: 'which',
      title: 'The dashboards and who sees them',
      paragraphs: [
        'Each dashboard shows what your roles let you read, and nothing more. A dashboard about a unit counts what its members shared with it, never a private entry, and a team too small to hide who did what is left out of the figures. The two consoles run a Unit Instance and the service: a Unit Instance role or a Vantage role does not read Marines’ records, which come only from a unit role, in the units it is granted in.',
      ],
      table: {
        caption: 'The dashboards',
        columns: ['Group', 'Page', 'What it shows, and to whom'],
        rows: [
          ['Personnel', 'Overview', 'Who is in the unit in view, how many shared work, the unit’s goals and its teams. Everyone with a view of a unit.'],
          ['Personnel', 'Workload', 'Where the unit’s open work stands, how old it is, what is unassigned or waiting, and who holds what. Leaders with View shared records.'],
          ['Evaluations & Reports', 'Unit dashboard', 'The unit’s output, documents, duty, training and roster in figures (chapter 9). Leaders with View shared records.'],
          ['Administration', 'Access log', 'Everything recorded in the unit: who did what, when, and about whom. People with View access log.'],
          ['Administration', 'Unit Manager console', 'The Unit Instance at a glance, and the pages that run it. People who hold a Unit Instance role. For a Fire Team Leader without one, the Team console of their assigned team.'],
          ['Administration', 'Vantage Administrator console', 'The service at a glance, and the pages that run it. People who hold a Vantage role.'],
        ],
      },
    },
    {
      id: 'personnel',
      title: 'The Personnel overview and workload',
      paragraphs: [
        '**Personnel → Overview** is headed by the unit in view. It counts its Marines, how many shared work, and the value they recorded, lists the goals the unit and its command are working toward, and, for a command, shows each team, which opens on its own. **Personnel → Workload** shows where the unit’s open work stands: how old it is, what is unassigned, what needs a decision and what the unit is waiting on. With Open member records it also shows each person’s recorded work beside what they hold now.',
      ],
      screen: 'workload',
      workflows: [
        {
          id: 'read-overview',
          title: 'Read the Personnel overview',
          purpose: 'See who is in your unit and whether they are recording their work, at a glance.',
          when: 'You take over a unit, before a staff meeting, or when you check that your Marines log and share their work.',
          needs: ['The unit in view at the top of the menu.'],
          steps: [
            { text: 'Choose the unit in the view switcher at the top of the menu (chapter 3).' },
            { text: 'Open **Personnel → Overview**.' },
            { text: 'Read the counts, the unit’s goals and, for a command, each team. Select a team’s **Open** to see it on its own.' },
          ],
          result: 'You see the unit’s people and how many of them shared work, with its goals and teams.',
          mistakes: ['Reading a low share of contributors as low effort. It counts only work shared with the unit; ask your Marines to share their entries.'],
          troubleshooting: [
            { problem: 'A team says it has fewer than a set number of contributors, so its figures are not shown.', fix: 'Too few people shared work for its figures to hide who did what. They show once enough people share.' },
            { problem: 'The page says the view could not be loaded.', fix: 'Try another view from the switcher, or reload the page.' },
          ],
          permissions: 'Everyone with a view of a unit.',
        },
        {
          id: 'read-workload',
          title: 'Read the unit’s workload and rebalance it',
          purpose: 'Find work that is stuck, old or unassigned, and see who carries what, so you can move it.',
          when: 'Daily or weekly, before documents come due, or when someone is leaving.',
          needs: ['The unit in view, and the window of dates to count recorded work in.'],
          steps: [
            { text: 'Open **Personnel → Workload** and choose the **Window**.' },
            { text: 'Read **Where open work stands**, **Age of open work** and **What the section is waiting on**. Select **How to read these numbers** for what each one counts.' },
            { text: 'Read **Unassigned**, soonest due first, and **Needs a decision**.' },
            { text: 'Under **By person**, compare what each person holds now with what they recorded in the window.' },
            { text: 'To move work, open the documents and hand them off, or select several in **Work → Queue** and assign them (chapter 7).' },
          ],
          result: 'You know what is stuck and who carries what, and the work you moved shows under its new holder.',
          mistakes: ['Reading time open as time worked. Age is calendar time since the document opened, never counted as work.'],
          troubleshooting: [
            { problem: 'The page says workload is not available for this unit.', fix: 'It needs View shared records in the unit in view.' },
            { problem: 'The page shows section totals only.', fix: 'The breakdown by person needs Open member records.' },
          ],
          permissions: 'Leaders whose role in the unit carries View shared records. Moving another person’s documents takes Reassign work.',
        },
      ],
    },
    {
      id: 'access-log',
      title: 'The unit’s access log',
      paragraphs: [
        '**Administration → Access log** shows everything recorded in the unit, newest first: who did it, what they did, when, and about whom. It is drawn from the same tamper-evident audit trail the Unit Manager console reads, without anyone’s network address or electronic data interchange personal identifier (EDIPI), and it offers no file to take away.',
      ],
      workflows: [
        {
          id: 'read-access-log',
          title: 'Check who opened or changed records in your unit',
          purpose: 'Answer who looked at or changed a record, and when.',
          when: 'A Marine asks who opened their records, or you check that access in your unit is proper.',
          needs: ['What you are looking for: a person, an action or a period.'],
          steps: [
            { text: 'Open **Administration → Access log**.' },
            { text: 'Type a name, username or action in **Search**, or choose an **Action** and **Category**, and the **From (UTC)** and **To (UTC)** dates, in Coordinated Universal Time. Select **Apply**.' },
            { text: 'Read the entries. Select **Load older** for earlier ones, and **Clear** to start again.' },
          ],
          result: 'The entries that match are listed, each with when it was, who acted, what they did and whom it was about.',
          mistakes: ['Reading the dates as local time. They are in UTC; allow for your time zone.'],
          troubleshooting: [
            { problem: 'Nothing matches.', fix: 'Try a wider date range, another category or another action.' },
            { problem: 'Access log is not in the menu.', fix: 'It needs View access log in the unit.' },
          ],
          permissions: 'People whose role in the unit carries View access log.',
        },
      ],
    },
    {
      id: 'unit-manager-console',
      title: 'The Unit Manager console',
      paragraphs: [
        'The Unit Manager console runs a Unit Instance. It opens on **Overview**: what is waiting on you, the Unit Instance’s counts and trends, its recent activity, your role there, and the state of its records and personnel feed. Its other pages sit under People and units, Work, Configuration, Data and Oversight, and each shows only to the roles that can use it; chapters 13 and 14 cover them.',
        'The console asks you to confirm it is you, with your password or your Common Access Card (CAC), before it shows anything, and the confirmation lasts ten minutes.',
        'A Fire Team Leader with no Unit Instance role opens the **Team console** from the same place in the menu. It shows their assigned team’s personnel, open tasks, counseling due and readiness reported, and its roster, with links to the pages their role in the team opens. It runs nothing in the Unit Instance. Both the billet and the role count: the person’s billet in the team is Fire Team Leader, and they hold the Fire Team Leader role, or one that carries as much, in that same team.',
      ],
      screen: 'console-overview',
      workflows: [
        {
          id: 'open-console',
          title: 'Open the Unit Manager console and act on what is waiting',
          purpose: 'See the state of your Unit Instance and answer what waits on you.',
          when: 'Daily, or when a notification says something in the Unit Instance needs you.',
          needs: ['A Unit Instance role: Lead Unit Manager, Unit Manager, Records Officer or Unit Auditor.'],
          steps: [
            { text: 'Open **Administration → Unit Manager console**.' },
            { text: 'In **Confirm it is you**, enter your **Current password**, or present your card, and select **Confirm**.' },
            { text: 'Read **Waiting on you**. Each item opens the page that answers it.' },
            { text: 'Read the counts, **Trends** and **Recent activity**, and under **Your role here**, what you can do.' },
          ],
          result: 'You see what the Unit Instance needs from you and where to answer it.',
          mistakes: ['Expecting the console to show Marines’ records. A Unit Instance role runs the Unit Instance; reading records takes a unit role.'],
          troubleshooting: [
            { problem: 'Unit Manager console is not in the menu.', fix: 'It shows to people who hold a Unit Instance role. A Fire Team Leader without one sees an entry that opens the Team console instead. Ask your Lead Unit Manager.' },
            { problem: 'The confirmation says your account has no password or card to confirm with.', fix: 'Sign out and sign in again; a fresh sign-in counts for ten minutes.' },
          ],
          permissions: 'People who hold a Unit Instance role. Each page within shows to the roles that can use it.',
        },
        {
          id: 'read-audit-trail',
          title: 'Read and export the Unit Instance’s audit trail',
          purpose: 'Review what was done in the Unit Instance, and keep a copy for an inspection or an investigation.',
          when: 'An inspection, a question about who changed something, or a periodic review.',
          needs: ['The period and any person or action you are looking for.'],
          steps: [
            { text: 'In the Unit Manager console, select **Audit trail** under Oversight.' },
            { text: 'Check the line above the entries, which says whether the chain is intact and how many entries it holds.' },
            { text: 'Search, filter and select **Apply** as in the unit’s access log.' },
            { text: 'Select **Export CSV** to download what matches as comma-separated values (CSV) for a spreadsheet, or **Export JSON** for JavaScript Object Notation (JSON) a program can read.' },
          ],
          result: 'The entries are listed, and the file downloads. The download is itself recorded in the audit trail.',
          mistakes: ['Ignoring a broken chain. A broken chain means an entry was changed outside Vantage; tell Vantage support at once.'],
          troubleshooting: [
            { problem: 'The trail says the chain is broken.', fix: 'Tell Vantage support. The trail is kept for every Unit Instance at once, so the service restores it and investigates.' },
          ],
          permissions: 'Everyone who holds a Unit Instance role: Lead Unit Managers, Unit Managers, Records Officers and Unit Auditors.',
        },
      ],
    },
    {
      id: 'admin-console',
      title: 'The Vantage Administrator console',
      paragraphs: [
        'The Vantage Administrator console runs the service for every Unit Instance on it. Its **Overview** shows the Unit Instances, accounts, access, the database, email and the integrity of the audit chain, and lists what needs attention. Its other pages sit under Unit Instances, People and sign-in, Configuration, Guidance, Running the service and Oversight. It sees inside a Unit Instance only through Vantage access: a read-only look for a set time that the Unit Instance approves.',
      ],
      workflows: [
        {
          id: 'service-overview',
          title: 'Check the health of the service',
          purpose: 'Find and act on anything wrong with the service before users meet it.',
          when: 'At the start of each duty day, after an upgrade, or when users report a problem.',
          needs: ['A Vantage role.'],
          steps: [
            { text: 'Open **Administration → Vantage Administrator console** and confirm it is you.' },
            { text: 'Read **Health**, which lists every check that needs attention. Then read **Waiting on you**, **Scheduled jobs**, **Audit chain** and **Email**.' },
            { text: 'Open the page each problem names, such as **Operations** or **Email**, and act on it.' },
          ],
          result: 'You know the state of the service, and each problem has been opened where it is fixed.',
          mistakes: ['Looking inside a Unit Instance to diagnose its problem without its approval. Ask for Vantage access through the console; its Lead Unit Managers approve or refuse.'],
          troubleshooting: [
            { problem: 'The audit chain shows as broken.', fix: 'Restore from a backup taken before that point and investigate, as the console directs.' },
            { problem: 'Vantage Administrator console is not in the menu.', fix: 'It shows only to people who hold a Vantage role (chapter 4).' },
          ],
          permissions: 'People who hold a Vantage role. Each page within shows to the roles that can use it.',
        },
      ],
    },
  ],
};
