import { EVERY_READER, type ManualChapter } from '../model.ts';

export const NOTIFICATIONS: ManualChapter = {
  id: 'notifications',
  number: 16,
  title: 'Understanding notifications and announcements',
  readers: EVERY_READER,
  summary: 'How Vantage tells you what needs you and what is happening: notices and the questions waiting on you, choosing what you are told and a weekly email, the announcement banner and planned maintenance, a leader’s message to the team, and the Marine Corps administrative messages Vantage reads for you.',
  sections: [
    {
      id: 'kinds',
      title: 'How Vantage tells you things',
      paragraphs: [
        'Vantage tells you things in a few places, each for its own purpose. What needs you lands as a notice under the bell. What everyone should know shows as a banner across the top of every page, from its start to its end. Unit Managers greet their members on Today, and leaders message their teams.',
      ],
      table: {
        caption: 'Where each kind of message appears',
        columns: ['Kind', 'Who sends it', 'Where it appears'],
        rows: [
          ['Notice', 'Vantage, when something happens that involves you', 'The bell in the top bar, and the Notifications page.'],
          ['Question or review request', 'A person who asks you about a record', 'The Notifications page, under Asked of you, until you answer it on the record.'],
          ['Announcement', 'Your Unit Managers, or Vantage for everyone', 'A banner at the top of every page, from its start to its end.'],
          ['Scheduled maintenance', 'Vantage Administrators', 'The same banner, ahead of and during the work.'],
          ['Welcome message', 'Your Unit Managers', 'The top of Today, until it changes or you hide it.'],
          ['Team message', 'A leader with Manage members', 'A notice in Vantage, and email where your deployment sends it.'],
          ['What’s new', 'Vantage, with each new version', 'The account menu, marked until you read it.'],
          ['Weekly digest', 'Vantage, if you ask for it', 'Your email, on the day and hour you choose.'],
        ],
      },
    },
    {
      id: 'notices',
      title: 'Notices and requests',
      paragraphs: [
        'Notices fall into groups: things asked of you, decisions on your records, mentions, discussion on records you are part of, work updates, your unit, new Marine Administrative Messages (MARADMINs), security and operations. You may turn off discussion, work updates and the MARADMIN group, which is labelled Announcements, if they are more than you need. Everything else always arrives, because it is something you are asked to do or must know. A notice says what happened and where; what anyone wrote is on the record itself. Notices are kept for 180 days.',
      ],
      screen: 'notifications-page',
      workflows: [
        {
          id: 'work-notices',
          title: 'Work through your notices and requests',
          purpose: 'See everything that involves you, answer what is asked of you, and clear what you have read.',
          when: 'The bell shows a count, or at the start of each day.',
          needs: ['Nothing beyond your account.'],
          steps: [
            { text: 'Select the bell in the top bar, then **See all**.' },
            { text: 'Under **Notices**, choose **All** or **Unread**, and a group to narrow the list. Open a notice to go to what it is about.' },
            { text: 'Opening a notice marks it read. One with nothing to open has **Mark read** instead. **Mark all read** clears every notice, or every one in the group you chose.' },
            { text: 'Select **Asked of you / You asked**. Answer each question or review request waiting on you on the record itself; the ones you sent stay listed until they are answered.' },
          ],
          result: 'Each notice is read or dealt with, and each request is answered on its record.',
          mistakes: ['Marking a request read without answering it. A request stays under Asked of you until you answer it on the record.'],
          troubleshooting: [
            { problem: 'A request says you can no longer answer it.', fix: 'It is still open, but you cannot answer it now, usually because the record’s Marine left the unit and it takes no more comments. Ask whoever sent it to withdraw it.' },
            { problem: 'The page says you are caught up.', fix: 'Nothing is unread. Choose **All** to see the notices you have read.' },
          ],
          permissions: 'Everyone.',
        },
        {
          id: 'choose-notices',
          title: 'Choose what you are told, and get a weekly email',
          purpose: 'Keep notices to what you need, and get a summary by email each week.',
          when: 'Notices are more than you need, or you want a weekly summary in your inbox.',
          needs: ['An email address in your profile, for the weekly digest.'],
          steps: [
            { text: 'Open **Settings → Notifications**.' },
            { text: 'Under **What you are told**, turn off **Discussion**, **Work updates** or **Announcements** if you do not need them.' },
            { text: 'Under **Weekly email**, tick **Send me a weekly digest** and choose the **Day** and **Hour**. Select **Send one now** to see one.' },
          ],
          result: 'Notices you turned off no longer arrive, and the digest arrives each week at the time you chose.',
          mistakes: ['Expecting to turn off what you are asked to do. Requests, decisions on your records and security notices always arrive.'],
          troubleshooting: [
            { problem: 'The digest asks for an email first.', fix: 'Add an email address under **Settings → Profile**.' },
            { problem: 'The digest arrives an hour off.', fix: 'The hour is in the time zone you chose under **Settings → Profile**, or your unit’s when you chose none; the page names the one in use. Choose your **Time zone** there.' },
          ],
          permissions: 'Everyone.',
        },
      ],
    },
    {
      id: 'announcements',
      title: 'Announcements and planned maintenance',
      paragraphs: [
        'An announcement shows as a banner across the top of every page, from the time it starts until it ends or is withdrawn, on pages already open too. A Unit Instance’s announcements reach its members, and Vantage’s reach everyone, on the sign-in page and in both consoles as well. Planned maintenance shows the same way: ahead of time it says when the work starts and ends, and during it only Vantage staff can use Vantage.',
      ],
      workflows: [
        {
          id: 'post-announcement',
          title: 'Post an announcement to your Unit Instance',
          purpose: 'Tell every member something they should know, for as long as it matters.',
          when: 'A deadline, a closure, a change of procedure, or anything every member should see.',
          needs: ['The message, and when it should start and end.'],
          steps: [
            { text: 'In the Unit Manager console, select **Announcements** under Configuration.' },
            { text: 'Under **New announcement**, write the **Message**.' },
            { text: 'Choose when it **Starts** and **Ends**, in your browser’s time zone. Leave **Ends** blank to show it until you withdraw it.' },
            { text: 'Select **Post now**, or **Schedule** for a later start.' },
          ],
          result: 'The message **Posted. It shows now.** or **Scheduled. It appears on its own at the start.** appears. The banner shows on every member’s pages for its time, and the history keeps every post, edit and withdrawal.',
          mistakes: ['Leaving an announcement up after it stops mattering. Give it an end, or withdraw it; members cannot hide a banner.'],
          troubleshooting: [
            { problem: 'Vantage asks you to withdraw or let one end before posting another.', fix: 'Only a few may show or wait at once. Withdraw one that is no longer needed.' },
            { problem: 'A posted announcement has a mistake.', fix: 'Select **Edit** and correct it, or **Withdraw** it; it is gone from every page within a minute.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers, whose roles carry Unit Instance settings. Vantage Administrators post announcements for everyone from **Announcements** in their console, the same way.',
        },
      ],
    },
    {
      id: 'team-message',
      title: 'Messaging your team',
      paragraphs: [
        'A leader who manages a unit’s members can message the whole team from the Personnel pages. Each Marine gets their own copy, nobody sees anyone else’s address, and the message arrives as a notice in Vantage and by email where your deployment sends it. Replies go to the leader’s own email.',
      ],
      workflows: [
        {
          id: 'email-team',
          title: 'Message the team',
          purpose: 'Reach every Marine in the unit at once with something they need to act on.',
          when: 'A deadline, a tasking or a change every Marine in the unit should know about.',
          needs: ['A subject and message, any files to attach, and an email address in your profile so replies reach you.'],
          steps: [
            { text: 'Open **Personnel → Roster**, or another Personnel page, for the unit, and select **Email the team**.' },
            { text: 'Write the **Subject** and **Message** in plain words.' },
            { text: 'To attach files, choose them under **Add files**, and tick that you understand files cannot be withdrawn once the message is sent.' },
            { text: 'Select **Send**.' },
          ],
          result: 'Vantage says how many Marines it reached. Each has the message as a notice, and in their email where it is sent.',
          mistakes: ['Attaching a file you may need to recall. Files cannot be withdrawn once sent; point to the record in Vantage instead where you can.'],
          troubleshooting: [
            { problem: 'Vantage says the files are too many or too large.', fix: 'Remove files until the message is within the limits it states.' },
            { problem: 'Email the team is not offered.', fix: 'It needs Manage members in the unit in view.' },
          ],
          permissions: 'Leaders whose role in the unit carries Manage members.',
        },
      ],
    },
    {
      id: 'maradmins',
      title: 'MARADMINs',
      paragraphs: [
        '**Training & Development → MARADMINs** lists the public Marine administrative messages Vantage reads from the official website, with their deadlines and whom they name, and marks those that name your pay grade or military occupational specialty (MOS). Where the service turns the feed off, the page says so. The message on the official site is the one that counts.',
      ],
      workflows: [
        {
          id: 'read-maradmins',
          title: 'Find the MARADMINs that concern you',
          purpose: 'See which administrative messages name you, and keep the ones you must act on.',
          when: 'A new MARADMIN notice arrives, or you check for messages about your grade or MOS.',
          needs: ['Your rank and MOS under **Settings → Profile**, so messages that name them are marked for you.'],
          steps: [
            { text: 'Open **Training & Development → MARADMINs**.' },
            { text: 'Choose **For you**, a **Topic**, or search by number or title.' },
            { text: 'Open a message to read its plain-language summary, and select **Save for later** to keep it.' },
            { text: 'Select **Read on marines.mil** to read the official message.' },
          ],
          result: 'You see the messages that name you, and the ones you saved stay at hand.',
          mistakes: ['Acting on the summary alone. The official message is the one that counts; read it before you act.'],
          troubleshooting: [
            { problem: 'The page says the MARADMIN feed is off.', fix: 'Vantage staff turn it on for the service. Read MARADMINs on the official site meanwhile.' },
            { problem: 'Nothing is marked for you.', fix: 'Add your rank and MOS in **Settings → Profile**.' },
          ],
          permissions: 'Everyone, where the service turns the feed on.',
        },
      ],
    },
  ],
};
