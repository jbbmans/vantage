import { EVERY_READER, type ManualChapter } from '../model.ts';

export const TROUBLESHOOTING: ManualChapter = {
  id: 'troubleshooting',
  number: 17,
  title: 'Troubleshooting common problems',
  readers: EVERY_READER,
  summary: 'What the messages Vantage shows mean and what to do about each, the usual causes of trouble signing in, finding a page, working with files and imports, and how to ask for help so the problem is fixed the first time.',
  sections: [
    {
      id: 'method',
      title: 'Working out what is wrong',
      paragraphs: [
        'Most problems come from one of four things: the unit in view is not the one you meant, your role does not include what you are trying to do, the Unit Instance has turned a module off, or the connection or session has dropped. Vantage says which in its message. Nothing you saved is lost when a page fails to load: your records are kept on the server, and entries you logged offline wait on your device until the connection returns.',
        'Every workflow in this manual ends with the problems people meet in it and their fixes. This chapter gathers the ones that can happen anywhere.',
      ],
      workflows: [
        {
          id: 'work-it-out',
          title: 'Work out why something is not working',
          purpose: 'Find the cause of a problem yourself, quickly, before asking anyone.',
          when: 'A page, button or figure is not what you expect, or Vantage shows a message.',
          needs: ['What you were trying to do, and what Vantage said.'],
          steps: [
            { text: 'Read the message Vantage shows, and find it in the table of messages in this chapter.' },
            { text: 'Check the unit in view at the top of the menu. Pages, figures and buttons follow it (chapter 3).' },
            { text: 'Check your units and the roles you hold in each, listed under **Units** in **Settings → Profile**, and whether the page belongs to a module your Unit Instance offers.' },
            { text: 'Select **Try again**, or reload the page.' },
            { text: 'Look the task up in this manual or the field guide under **Help → Field guide**. If that does not answer it, ask for help as this chapter describes.' },
          ],
          result: 'You know the cause, and either the problem is fixed or you know whom to ask and what to tell them.',
          mistakes: ['Signing out and in again as a first step. It rarely helps and can lose a form you were filling in; read the message first.'],
          troubleshooting: [
            { problem: 'The same error comes back on every page.', fix: 'The service may be down or under maintenance. Check the banner at the top of the page, and tell your Unit Manager if there is none.' },
          ],
          permissions: 'Everyone.',
        },
      ],
    },
    {
      id: 'messages',
      title: 'The messages Vantage shows',
      paragraphs: [
        'When a page cannot show what it should, Vantage says why in a few plain words and offers what you can do next.',
      ],
      table: {
        caption: 'Messages and what to do',
        columns: ['Message', 'What it means', 'What to do'],
        rows: [
          ['You are offline', 'The connection dropped. Nothing is lost.', 'Wait for the connection, or reconnect. The page loads again by itself, and offline entries are sent (chapter 2).'],
          ['Your session ended', 'You were signed out, after 15 idle minutes or by a sign-out elsewhere.', 'Sign in again in the same tab and you are back on the page you were on. Text you had not saved is not kept.'],
          ['Not yours to see', 'Your role does not include this.', 'Ask a unit leader whether your role should include it.'],
          ['Not here any more', 'It was removed or moved, or the link is out of date.', 'Find it again with search, or ask whoever sent the link.'],
          ['This could not load', 'The server did not answer properly.', 'Select Try again. If it keeps happening, tell your Unit Manager or Vantage support.'],
          ['This page hit an error', 'The page failed. Your records are safe and nothing was changed.', 'Select Try again, Reload, or Today.'],
          ['Vantage was updated, or A new version of Vantage is ready', 'A newer version was published while the page was open.', 'Select Reload. Nothing you saved is affected.'],
          ['This page could not load offline', 'Its code was not saved on this device.', 'Reconnect, then reload.'],
          ['Scheduled maintenance', 'Vantage is closed for planned work, or soon will be.', 'Finish and save before it starts. Only Vantage staff can use Vantage until it opens again.'],
        ],
      },
    },
    {
      id: 'sign-in',
      title: 'Signing in',
      paragraphs: [
        'Sign-in trouble has a few usual causes. Each has a fix you can make yourself or a person who can make it for you, and none needs you to share your password with anyone.',
      ],
      table: {
        caption: 'Sign-in problems',
        columns: ['Problem', 'Likely cause', 'What to do'],
        rows: [
          ['The password is refused', 'It was mistyped or forgotten.', 'Use the Forgot your password link on the sign-in page and set a new one (chapter 1).'],
          ['The account is locked', 'Too many failed attempts.', 'Ask your Unit Manager to unlock it in the Unit Manager console, or wait and try again later.'],
          ['The Common Access Card (CAC) is not recognized', 'The electronic data interchange personal identifier (EDIPI) on your account does not match the card, or the card is expired or revoked.', 'Ask your Unit Manager to check the EDIPI on your account (chapter 14).'],
          ['The authenticator code is refused', 'The device clock is wrong, or the code was used.', 'Set the device to set its time automatically, and enter the next code.'],
          ['The device with your second factor is lost', 'Your second factor cannot be reached.', 'Choose Use a recovery code at the second step and enter one of yours. Without one, ask Vantage support to reset your second factor; they confirm who you are first.'],
          ['The invitation link has expired', 'It works once, for seven days.', 'Ask the person who invited you for a new one.'],
        ],
      },
    },
    {
      id: 'finding',
      title: 'Finding pages, buttons and figures',
      paragraphs: [
        'What you see depends on your roles, the unit in view and the modules your Unit Instance offers. A page or button you expect but cannot see is almost always one of these, never a fault in your account.',
      ],
      table: {
        caption: 'When something is not where you expect',
        columns: ['Problem', 'Likely cause', 'What to do'],
        rows: [
          ['A page is not in the menu', 'Your role does not include it, or the module is off.', 'Ask a unit leader about your role, or a Unit Manager about the module.'],
          ['A page says it is not available for this unit', 'It needs a permission you do not hold in the unit in view.', 'Switch to a unit where you hold it, or ask a leader.'],
          ['A button is missing', 'Your role does not carry the permission it needs.', 'Each workflow in this manual names the permission. Ask a leader.'],
          ['The figures look too low', 'Unit figures count only what members shared with the unit.', 'Ask your Marines to share their entries with the unit.'],
          ['The figures are for the wrong unit', 'A different unit is in view.', 'Choose the unit in the view switcher at the top of the menu.'],
        ],
      },
    },
    {
      id: 'files',
      title: 'Files, imports and downloads',
      paragraphs: [
        'Files are checked as they arrive, and spreadsheets are read, never run. Downloads follow the same permissions as the pages that offer them.',
      ],
      table: {
        caption: 'Problems with files',
        columns: ['Problem', 'Likely cause', 'What to do'],
        rows: [
          ['A file is refused', 'It is not a type the form names, or larger than the size it states.', 'Save it as a type the form lists, or make it smaller, and attach it again.'],
          ['No files can be attached', 'Vantage has turned attachments off for the Unit Instance.', 'Add an evidence link to where the file is kept instead (chapter 6).'],
          ['Import rows are refused', 'Their identifiers were stored in scientific notation, rounded, or replaced with an error.', 'Fix the column in the source, export again and import again (chapter 8).'],
          ['Only the first rows were read', 'The sheet is larger than Vantage reads in one pass.', 'Split the sheet and import the rest as a second file.'],
          ['A report offers no file', 'Taking a unit’s records away needs Export unit data.', 'Print it from the page, or ask a leader about the permission (chapter 9).'],
        ],
      },
    },
    {
      id: 'asking',
      title: 'Asking for help',
      paragraphs: [
        '**Help → Support** sends a request to the people who can fix the problem: your unit’s support staff, or the people who run Vantage. You are told when they answer. A request that says what you were doing, what you expected and the exact message is usually answered the first time.',
      ],
      workflows: [
        {
          id: 'report-problem',
          title: 'Report a problem so it can be fixed',
          purpose: 'Get a problem fixed with as few questions back as possible.',
          when: 'You worked through this chapter and the problem remains.',
          needs: ['The page you were on, what you were trying to do, and the exact words of any message.'],
          steps: [
            { text: 'Open **Help → Support**.' },
            { text: 'Write **What is wrong** in a line, and choose what it is **About**: your account, your records or data, signing in, something broken, or something else.' },
            { text: 'Choose whom to **Send to**: your unit’s support staff, or the people who run Vantage.' },
            { text: 'Under **What happened**, say what you tried, what you expected, and what Vantage said, word for word.' },
            { text: 'Select **Send request**.' },
          ],
          result: 'The message **Request sent.** appears. You are told when someone answers, and the request shows its state until it is resolved.',
          mistakes: ['Putting a password, a Social Security number or medical details in a request. Nobody needs them to help you; leave them out.'],
          troubleshooting: [
            { problem: 'You cannot sign in to ask.', fix: 'Select **Need help?** on the sign-in page (chapter 1); it reaches the people who run Vantage.' },
          ],
          permissions: 'Everyone.',
        },
      ],
    },
  ],
};
