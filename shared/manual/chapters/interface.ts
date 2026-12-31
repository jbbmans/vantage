import { EVERY_READER, type ManualChapter } from '../model.ts';

export const INTERFACE: ManualChapter = {
  id: 'interface',
  number: 2,
  title: 'Understanding the interface',
  readers: EVERY_READER,
  summary: 'The parts every page shares, what changes with your role, the Today page, the top bar, the messages Vantage shows, and how to change the way it looks.',
  sections: [
    {
      id: 'layout',
      title: 'The parts of every page',
      paragraphs: [
        'Every page has three parts: the menu down the left side, the top bar across the top, and the page itself in the middle. The menu and the top bar stay in place as you move between pages.',
      ],
      screen: 'today-marine',
      points: [
        '**The menu** lists the pages you may open, in groups. **Today** is at the top and **Settings** near the bottom. Above the groups, the name of the unit in view opens the list of views (chapter 3). At the very bottom, your name opens the account menu.',
        '**The top bar** holds the search box, the **Log activity** button and the bell for notifications. On a narrow screen the menu folds away behind the menu button at the left of the top bar, and your initials at its right open the account menu.',
        '**The page** opens with its title, a line saying what the page is for, and the page’s own buttons at the right of the title. Below come its panels, lists and tables.',
      ],
    },
    {
      id: 'roles-and-menu',
      title: 'What you see depends on your roles',
      paragraphs: [
        'Vantage shows each person only the pages they may use. A Marine with no leadership role sees their own work and records; a leader also sees the Marines in the units they lead; a Unit Manager also reaches the Unit Manager console. Nothing is greyed out: a page you may not use is simply not in your menu.',
        'Your Unit Instance can also turn whole modules off, such as Correspondence or Duty, for every one of its people. A page that belongs to a module that is off is left out of the menu for everyone in that Unit Instance.',
      ],
      table: {
        caption: 'Who sees each part of the menu',
        columns: ['Part of the menu', 'Shown to'],
        rows: [
          ['Today, Work, Records, Training & Development, Evaluations & Reports, Help and Settings', 'Everyone, less any module the Unit Instance has turned off.'],
          ['Personnel → Overview', 'Anyone who belongs to a unit.'],
          ['Personnel → Roster', 'People who read the shared records of the unit in view, and people who manage its members.'],
          ['Personnel → Workload and Evaluations & Reports → Unit dashboard', 'People who read the shared records of the unit in view.'],
          ['Work → Error reports', 'People who read the shared records of the unit in view, where the module is on.'],
          ['Administration → Invitations, Roles, Units and Access log', 'People whose roles let them invite members, manage roles, manage units or read the access log, each page for its own permission.'],
          ['Administration → Unit Manager console', 'People who hold a role in a Unit Instance. A Fire Team Leader without one has an entry here that opens the Team console, for their assigned team.'],
          ['Administration → Vantage Administrator console', 'People who hold a Vantage role.'],
          ['Training & Development → MARADMINs', 'Everyone, where the deployment receives Marine Administrative Messages (MARADMINs).'],
        ],
      },
    },
    {
      id: 'today',
      title: 'Today',
      paragraphs: [
        '**Today** is the first page after sign-in and the first entry in the menu. At its top, tiles start the usual work: **Log what you did**, **Add a task**, **Pick up work** and, for a leader, **Hand out work**. They stay where they are: **Arrange** does not hide or move them.',
        'Under the tiles, the main column opens with **Needs you**: the work, questions and reviews waiting on you, in the order to take them. A leader sees the figures of the section in view above it. The other panels sit beside it and below it, and each can be shown, hidden and moved for yourself.',
        'In your first weeks, a **Your first week** card at the top lists the first things to do, such as protecting your sign-in and checking your profile. Each step ticks itself off when it is done, and the card’s close button puts it away.',
      ],
      table: {
        caption: 'The panels of Today',
        columns: ['Panel', 'What it shows'],
        rows: [
          ['Needs you', 'What is overdue, what you are asked, what is due soon, what you hold, then what you started. Always first in the main column. A task is checked off with its circle, and a document that follows no procedure has Done on its row.'],
          ['Section figures', 'For leaders: the figures of the section in view.'],
          ['Waiting on someone else', 'What you asked of others, and work that waits on them.'],
          ['Open to claim', 'Unassigned work in your units, each with Claim on its row.'],
          ['Since you last looked', 'What changed on your records and work.'],
          ['Your record and development', 'Your figures, goals and next career step.'],
          ['Pick up where you left off', 'What you were working on last.'],
          ['The unit in view', 'What needs a decision in the unit you are viewing, or how it is doing.'],
          ['Outcomes you logged', 'Your outcomes over the period, and where you stand.'],
        ],
      },
      workflows: [
        {
          id: 'arrange-today',
          title: 'Arrange the Today page',
          purpose: 'Show the panels you use, hide the rest, and put them in the order you read them.',
          when: 'Today shows panels you do not need, or the panel you check most is too far down.',
          needs: ['Nothing.'],
          steps: [
            { text: 'Open **Today** and select **Arrange** at the right of the page title.' },
            { text: 'In **Arrange Today**, the panels are listed under the place they sit on the page. Turn a panel’s switch off to hide it, or on to show it.' },
            { text: 'Use the up and down arrows beside a panel to move it within its place.' },
            { text: 'Select **Save**.' },
          ],
          result: 'The message **Today saved.** appears and the page shows your arrangement. It follows you to every device you sign in on.',
          mistakes: ['Looking for a switch to hide Needs you. It cannot be hidden: it always leads the main column.'],
          troubleshooting: [
            { problem: 'You want the layout you started with.', fix: 'Open Arrange again and select the button that returns to your unit’s or Vantage’s layout. It is shown once you have saved a layout of your own.' },
          ],
          permissions: 'Everyone, for their own Today page. A Unit Manager can set the layout the unit starts with.',
        },
      ],
    },
    {
      id: 'top-bar',
      title: 'The top bar',
      paragraphs: [
        'The top bar holds the actions you need on every page. Search finds records, people and pages and is described in chapter 3. **Log activity** opens Quick Log, where you record a piece of work in one sentence; chapter 6 explains it.',
        'The bell shows how many notices you have not read. Notices tell you what happened on records you are part of: a question or a review asked of you, a decision on your record, a mention. A notice says what happened and where; what anyone wrote stays on the record itself. Notices are kept for 180 days.',
        'Your name at the bottom of the menu opens the account menu. It holds **Your profile**, **Settings**, the switch between the light and dark theme, **Keyboard shortcuts**, **What’s new** (what changed in recent versions), **Ask for help** and **Sign out**. People who hold a role in a Unit Instance also see **Unit Manager console**, a Fire Team Leader without one sees the entry that opens the Team console, and people who hold a Vantage role see **Vantage Administrator console**.',
      ],
      screen: 'account-menu',
      workflows: [
        {
          id: 'read-notifications',
          title: 'Read your notifications',
          purpose: 'See what happened on your records and answer what you were asked.',
          when: 'The bell shows a number, or you expect an answer from someone.',
          needs: ['Nothing.'],
          steps: [
            { text: 'Select the bell in the top bar. The panel lists your newest notices.', screen: 'notifications' },
            { text: 'Select a notice to open the record it is about. Opening it marks it read.' },
            { text: 'To clear the count without opening each one, select **Mark all read**.' },
            { text: 'To see everything, select **See all**. The **Notifications** page has two tabs: **Notices**, and **Asked of you / You asked** for the questions and reviews still waiting.' },
          ],
          result: 'The count on the bell goes down as notices are read. When none are left, the panel says **You are caught up**.',
          mistakes: ['Marking all read before answering what you were asked. Questions and reviews stay listed under Asked of you until you answer them, whatever the bell shows.'],
          troubleshooting: [
            { problem: 'The panel says your notifications could not load.', fix: 'Select **Try again**. If it keeps failing, your connection or the server is down; the notices wait until it returns.' },
            { problem: 'You receive notices you do not want.', fix: 'Select **Choose what you are told** on the Notifications page, or open **Settings → Notifications**.' },
          ],
          permissions: 'Everyone, for their own notifications.',
        },
      ],
    },
    {
      id: 'messages',
      title: 'Messages and status',
      paragraphs: [
        'Vantage confirms each change with a short message at the bottom of the screen, such as **Today saved.**, and says plainly when something did not work and what to do next. Where a change can be taken back, such as a document marked done, a claim, a task checked off or a deleted document, the message offers **Undo** for about ten seconds and stays while the pointer rests on it; `Ctrl`+`Z` (`Command`+`Z` on a Mac) presses it. A change that cannot be undone, such as deleting a record, first asks you to confirm it in a dialog that names what will happen. Deleting every document in the queue asks too: the dialog says how many documents go and whose open work is among them, and each of those people is told.',
        'When a panel cannot load, it says so in its own space and offers **Try again**; the rest of the page keeps working. When the connection drops, the top bar shows **Offline** and new entries wait on your device until the connection returns.',
        'When a new version of Vantage is installed while you are working, a bar says **A new version of Vantage is ready.** Select **Reload** when you reach a good stopping point; anything you have saved is kept.',
      ],
      workflows: [
        {
          id: 'sync-offline-entries',
          title: 'Send entries saved while offline',
          purpose: 'Make sure entries you logged without a connection reach the server.',
          when: 'The top bar shows a button with a count of entries waiting to sync.',
          needs: ['A working connection.'],
          steps: [
            { text: 'Select the waiting-entries button in the top bar. **Waiting to sync** lists each entry saved on this device.' },
            { text: 'Select **Try again now** to send them at once. They also send themselves when the connection returns.' },
            { text: 'To drop an entry you no longer want, select **Discard**, then **Discard for good**.' },
          ],
          result: 'The list reads **Nothing is waiting. Everything reached the server.** and the button leaves the top bar.',
          mistakes: ['Signing out or clearing the browser while entries are waiting. They are kept only on this device until they are sent.'],
          troubleshooting: [
            { problem: 'An entry shows **The server refused it** and a reason.', fix: 'The entry cannot be sent as it is. Log it again from Log activity with what the reason names corrected, then discard the waiting copy.' },
          ],
          permissions: 'Everyone, for entries saved on their own device.',
        },
      ],
    },
    {
      id: 'appearance',
      title: 'Changing how Vantage looks',
      paragraphs: [
        'The way Vantage looks is yours to set, under **Settings → Appearance**, and follows you to every device. Density and text size start from what your Unit Instance chose, or Vantage’s default where it chose none; their **Follow** choice keeps that.',
      ],
      points: [
        '**Mode**: Light, Dark, or System to follow your computer’s setting.',
        '**Density**: Comfortable, or Compact to fit more rows on the screen.',
        '**Text size**: Standard or Large.',
        '**Color**: a palette for the whole application, made for both light and dark.',
        '**Keyboard shortcuts** and the offer of a page’s tutorial under its title, each on or off.',
      ],
      workflows: [
        {
          id: 'change-appearance',
          title: 'Change the theme, density or text size',
          purpose: 'Make Vantage easier to read on your screen.',
          when: 'Text is too small, the screen is too bright, or you want to see more at once.',
          needs: ['Nothing.'],
          steps: [
            { text: 'Open **Settings → Appearance**.' },
            { text: 'Under **Theme**, choose a **Mode**, a **Density** and a **Text size**.' },
            { text: 'Under **Color**, choose a palette if you want a different one.' },
          ],
          result: 'Each choice takes effect at once and is saved without a separate save button.',
          mistakes: ['Expecting the change to reach other people. Appearance is yours alone; the Unit Instance’s defaults are set in the Unit Manager console.'],
          troubleshooting: [
            { problem: 'The theme switches between light and dark by itself.', fix: 'Mode is set to System, which follows your computer. Choose Light or Dark to fix it.' },
          ],
          permissions: 'Everyone, for their own account.',
        },
      ],
    },
  ],
};
