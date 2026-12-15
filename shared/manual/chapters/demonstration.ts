import { EVERY_READER, type ManualChapter } from '../model.ts';

export const DEMONSTRATION: ManualChapter = {
  id: 'demonstration',
  number: 15,
  title: 'Using the demonstration environment',
  readers: EVERY_READER,
  summary: 'How to show Vantage to someone without using real records: a demonstration instance of invented Marines, work and records inside your deployment, the people a Vantage Administrator adds to it for a time, and the separate synthetic demonstration site.',
  sections: [
    {
      id: 'what-it-is',
      title: 'What the demonstration environment is',
      paragraphs: [
        'A demonstration instance is a Unit Instance filled with invented people, work and records, walled off from every other Unit Instance. Its invented people never sign in. A Vantage Administrator makes it and adds real people to it, each with their own account and an end date. Each sees the demonstration and nothing else through it, works in it as a Marine, a leader or a Lead Unit Manager would, and keeps their account when their access ends.',
        'Some organizations also run a synthetic demonstration site, a separate deployment of Vantage with no sign-in, where anyone may look around as a Marine or a section lead. Everything there is invented, and changes last only a set number of hours. It is never run on the Marine Corps Enterprise Network (MCEN).',
        'Offer people outside your organization the synthetic demonstration site, not a demonstration instance. The site has a database of its own and no accounts, so nothing on your deployment is within its reach; a demonstration instance gives each person an account on your deployment, walled off from its real records.',
      ],
      table: {
        caption: 'What each person in a demonstration instance may do',
        columns: ['Access', 'What it allows'],
        rows: [
          ['Lead Unit Manager and unit leader', 'Runs its Unit Manager console, and sees the unit’s work and records as its leader.'],
          ['Lead Unit Manager', 'Runs its Unit Manager console.'],
          ['Unit leader', 'Sees the unit’s work and records as its leader.'],
          ['Member', 'Works the queue and keeps a record of their own, as a Marine of the unit.'],
        ],
      },
    },
    {
      id: 'running',
      title: 'Running a demonstration instance',
      paragraphs: [
        'The **Demonstration** page of the Vantage Administrator console makes the demonstration instance, adds people to it, shows what they did in the last 14 days, and starts it again from its invented data. Access lasts 30 days unless you choose otherwise, and at most a year. One form adds up to 25 people.',
      ],
      screen: 'demonstration',
      workflows: [
        {
          id: 'make-demo',
          title: 'Make a demonstration instance',
          purpose: 'Give your deployment a place to show Vantage with invented records.',
          when: 'Before the first demonstration, briefing or training session on the deployment.',
          needs: ['A name for it, if you want one other than the one offered.'],
          steps: [
            { text: 'Open **Administration → Vantage Administrator console** and select **Demonstration**.' },
            { text: 'Give it a **Name**, or leave it blank for the one offered, and select **Make a demonstration instance**.' },
          ],
          result: 'The message **Demonstration instance made.** appears, with the count of invented people and the day it was made.',
          mistakes: ['Putting real records into the demonstration. Everything in it is meant to be invented; use it only for showing and training.'],
          troubleshooting: [
            { problem: 'Demonstration is not in the console.', fix: 'It shows only to Vantage Administrators whose role carries the Unit Instances permission.' },
          ],
          permissions: 'Vantage Administrators whose role carries the Unit Instances permission.',
        },
        {
          id: 'add-demo-people',
          title: 'Add people to the demonstration',
          purpose: 'Let someone use the demonstration, for a set time, with the access they need.',
          when: 'Before a briefing, a trial within your organization, or a training class. For people outside your organization, offer the synthetic demonstration site instead.',
          needs: ['Each person’s rank, first and last name and email address, the access they need, and for how many days.'],
          steps: [
            { text: 'On the **Demonstration** page, under **Add people**, enter each person’s **Rank**, which is optional, **First name**, **Last name** and **Email**. Select **Add another person** for more.' },
            { text: 'Choose their **Access** and **For how many days**.' },
            { text: 'Select **Add this person**, or the **Add** button that counts the people when you add several.' },
            { text: 'Under **Sign-in details**, copy each new person’s username and temporary password, and hand each person theirs privately.' },
          ],
          result: 'The people are listed under **People** with their access and end date. A new person sets their own password at first sign-in; a person who already had an account signs in with their own password and is told they were added.',
          mistakes: ['Losing the sign-in details. They are shown this once; copy them before you leave the page.'],
          troubleshooting: [
            { problem: 'The days are refused.', fix: 'Access lasts between 1 and 365 days.' },
            { problem: 'A person sees no demonstration after signing in.', fix: 'Their access may have ended. Check the date under **People**, and add them again if needed.' },
          ],
          permissions: 'Vantage Administrators whose role carries the Unit Instances permission.',
        },
        {
          id: 'end-demo-access',
          title: 'End a person’s access, or start the demonstration again',
          purpose: 'Close the demonstration to someone, or reset it after a session.',
          when: 'A trial ends early, or a class has finished and the next needs a clean start.',
          needs: ['The person, or the decision to start again.'],
          steps: [
            { text: 'On the **Demonstration** page, select **End access** beside the person and confirm. They leave the demonstration now and are told when they next sign in.' },
            { text: 'To start again, select **Fresh copy** under **Activity and a fresh start**, read what happens, and confirm.' },
          ],
          result: 'An ended person’s account stays theirs, without the demonstration. A fresh copy starts again from its invented data, with the same people and dates, and archives the old one with everything done in it.',
          mistakes: ['Starting a fresh copy in the middle of a session. Everyone in it starts again from the invented data at once.'],
          troubleshooting: [
            { problem: 'Someone needs to see what was done before the fresh copy.', fix: 'The old copy is archived with everything done in it; ask a Vantage Administrator.' },
          ],
          permissions: 'Vantage Administrators whose role carries the Unit Instances permission.',
        },
      ],
    },
    {
      id: 'using',
      title: 'Using a demonstration',
      paragraphs: [
        'A person added to a demonstration signs in as usual and works in it like any Unit Instance: the queue, records, reports and, with the access for it, the Unit Manager console. The menu, the manual and every workflow in this book are the same. Their own records outside the demonstration stay private and separate.',
      ],
      workflows: [
        {
          id: 'use-demo',
          title: 'Work in a demonstration',
          purpose: 'Learn or show Vantage on invented records without touching real ones.',
          when: 'You were added to a demonstration for a briefing, a trial or a class.',
          needs: ['The username and temporary password you were given, or your own account.'],
          steps: [
            { text: 'Sign in. With a temporary password, choose your own password when asked (chapter 1).' },
            { text: 'Choose the demonstration in the view switcher at the top of the menu if you belong to other units too.' },
            { text: 'Work through what you came to see, following the chapters of this manual.' },
          ],
          result: 'You work with invented records exactly as you would with real ones, until your access ends.',
          mistakes: ['Entering real names or real figures into the demonstration. Everything in it should stay invented.'],
          troubleshooting: [
            { problem: 'The demonstration disappeared from your views.', fix: 'Your access ended on the date the administrator set. Ask them to add you again.' },
          ],
          permissions: 'People a Vantage Administrator added to the demonstration, with the access they were given.',
        },
        {
          id: 'use-synthetic-site',
          title: 'Look around the synthetic demonstration site',
          purpose: 'See Vantage before you have an account, as a Marine or a section lead.',
          when: 'Your organization offers the synthetic demonstration site and you want a first look.',
          needs: ['The site’s address from your organization.'],
          steps: [
            { text: 'Open the site. It starts at once, with no sign-in, and a banner says it is a synthetic demo.' },
            { text: 'In the banner, choose **Marine** or **Section lead** to see Vantage as each would.' },
            { text: 'Select **Start over** in the banner to begin again from the invented data.' },
          ],
          result: 'You see Vantage with invented work and records. What you change lasts the hours the banner states.',
          mistakes: ['Treating the site as a place to keep work. Nothing on it lasts, and it has no accounts.'],
          troubleshooting: [
            { problem: 'Settings has nothing to set under Security.', fix: 'The synthetic site has no sign-in, so there is no password, authenticator or passkey to set.' },
          ],
          permissions: 'Anyone with the site’s address.',
        },
      ],
    },
  ],
};
