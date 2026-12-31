import { EVERY_READER, type ManualChapter } from '../model.ts';

export const RECORDS: ManualChapter = {
  id: 'records',
  number: 6,
  title: 'Creating and managing records',
  readers: EVERY_READER,
  summary: 'What a record is, how to log an activity, how to change, move, delete and restore one, how to add files and evidence, how drafts work, and how to bring records in from a spreadsheet and take them out.',
  sections: [
    {
      id: 'what-a-record-is',
      title: 'What a record is',
      paragraphs: [
        'Your record is everything you did, with what backs it up. Most of it is activities: one piece of work, what came of it, and the figures that measure it. Awards, counselings, duty and training each have a page of their own, under **Records** and **Training & Development**, because each has its own form and its own rules.',
        'The reports Vantage builds, such as evaluation input for the Junior Enlisted Performance Evaluation System (JEPES) or a fitness report (FITREP), cite the records they are built from. A record with a measured result, a quantity and a value makes a stronger report than a record that only says what you worked on.',
      ],
      table: {
        caption: 'The parts of an activity',
        columns: ['Field', 'What to put in it'],
        rows: [
          ['Title', 'What you did, in a few words, such as “Reconciled aged unliquidated obligations”.'],
          ['Date', 'The day the work was done.'],
          ['Category', 'The kind of work, such as Fiscal & Financial, Leadership, or Training & PME for professional military education (PME).'],
          ['Action amount and Action unit', 'How many, and of what: 18, and unliquidated obligations (ULOs).'],
          ['Transaction value and Value type', 'The dollars tied to the action, and what they were: Reconciled, Obligated, Saved, Reviewed or Impact. Reviewed dollars are kept apart from the headline totals.'],
          ['Result', 'The so-what: what came of the work.'],
          ['Organization, System and Notes', 'Where it was done, the system it was done in, such as the Defense Agencies Initiative (DAI), and anything else worth keeping.'],
          ['Evaluation area', 'The JEPES area or FITREP section the work counts toward. Vantage suggests one from the category.'],
          ['Who can see this', 'Only me, or Share with unit and the unit (chapter 4).'],
        ],
      },
    },
    {
      id: 'logging',
      title: 'Logging an activity',
      paragraphs: [
        '**Log activity**, in the top bar of every page, opens Quick Log. Write the work the way you would say it out loud, with the result, the quantity and the value when you have them. Vantage reads the sentence and fills in the date, the quantity, the value and a likely evaluation area, and shows you what it understood before anything is saved. Check the fields it filled; change anything it got wrong.',
        'If your sentence reads like another kind of record, such as an award or a training course, Quick Log offers to save it as that instead. **Keep as activity** keeps it an activity.',
      ],
      screen: 'quick-log',
      workflows: [
        {
          id: 'log-activity',
          title: 'Log an activity',
          purpose: 'Record a piece of work so it counts on your record and in your reports.',
          when: 'As soon as you finish a piece of work worth remembering, while the figures are in front of you.',
          needs: ['What you did and what came of it.', 'The quantity, the dollar value and the system, when there are any.'],
          steps: [
            { text: 'Select **Log activity** in the top bar, or press `N`.' },
            { text: 'In **What did you do?**, write the work in one sentence, such as `Reconciled 18 ULOs totaling $41,200 in DAI yesterday, clearing the 120-day list`.' },
            { text: 'Check the fields Vantage filled in: **Date**, **Category**, **Action amount**, **Action unit**, **Transaction value**, **Value type**, the evaluation area (**JEPES area**, or **FITREP section** for a Sergeant and above) and **Result**. Correct any that are wrong.' },
            { text: 'To set the organization, system, notes or who can see it, select the line that opens the other fields.' },
            { text: 'Select **Save activity**.' },
          ],
          result: 'The activity is saved and listed under **Records → Activities**. It starts private unless you chose to share it.',
          mistakes: [
            'Leaving out the result. “Worked ULOs” says little; “cleared the 120-day list” says what the work achieved.',
            'Logging the same work twice. Search your activities before you log something from a while ago.',
          ],
          troubleshooting: [
            { problem: 'The button reads **Queue offline**.', fix: 'You are offline. Save it anyway: the activity waits on this device and is sent when the connection returns (chapter 2).' },
            { problem: 'Vantage read a figure wrongly.', fix: 'Change the field before you save. The sentence is only a starting point.' },
          ],
          permissions: 'Everyone, for their own record.',
        },
      ],
    },
    {
      id: 'changing',
      title: 'Changing, moving and deleting records',
      paragraphs: [
        'Open any entry from **Records → Activities** or from search to see it in full. Its page shows the details, how it reads as a bullet in a report, the evidence and files behind it, and where it counts. From there you edit it, move it, delete it, or log another like it.',
        'A deleted entry goes to a recycle bin for 30 days, where it is left out of every report and can be restored. After 30 days it is removed for good, unless a legal hold keeps it. An entry shared with a unit you have since left is frozen: it stays on your record and with that unit, and nobody can edit it.',
      ],
      screen: 'entry',
      workflows: [
        {
          id: 'edit-entry',
          title: 'Edit an entry',
          purpose: 'Correct or improve an entry you logged.',
          when: 'A figure was wrong, the result is now known, or you want the entry to read better in a report.',
          needs: ['Nothing beyond the entry.'],
          steps: [
            { text: 'Open **Records → Activities** and select the entry, or find it with search.' },
            { text: 'Select **Edit**.' },
            { text: 'In **Edit activity**, change the fields, then select **Save changes**.' },
          ],
          result: 'The message **Activity updated.** appears, and reports built from the entry from now on use the new values.',
          mistakes: ['Expecting a report you already saved to change. A saved version of a report keeps the words it was saved with.'],
          troubleshooting: [
            { problem: 'Edit is not shown.', fix: 'The entry is frozen because you left the unit it was shared with, or it is someone else’s and your role does not carry Edit others’ records.' },
          ],
          permissions: 'The entry’s owner. A leader whose role carries Edit others’ records may correct an entry shared with their unit, never a private one.',
        },
        {
          id: 'delete-entry',
          title: 'Delete an entry, and restore it',
          purpose: 'Remove an entry logged by mistake, or bring back one deleted in error.',
          when: 'An entry is a duplicate or was logged in error, or you deleted the wrong one.',
          needs: ['To restore, the entry must have been deleted less than 30 days ago.'],
          steps: [
            { text: 'Open the entry and select **Delete**. The confirmation says it moves to the recycle bin for 30 days; confirm it.' },
            { text: 'To restore it, open **Records → Activities**, select **Filters**, and set the quality filter to **Recycle bin (30 days)**.' },
            { text: 'Select **Restore** on the entry.' },
          ],
          result: 'A deleted entry leaves your lists and reports. A restored one comes back as it was, and the message **Entry restored.** confirms it.',
          mistakes: ['Waiting to restore. After 30 days a deleted entry is gone for good.'],
          troubleshooting: [
            { problem: 'A deleted training, award or counseling is not in the recycle bin filter.', fix: 'Those are restored with **Undo** on the message that confirms the delete, so act on it at once.' },
          ],
          permissions: 'The entry’s owner. A leader whose role carries Edit others’ records may delete an entry shared with their unit, never a private one, and can take it back only with **Undo** on the message that confirms it: the recycle bin is its owner’s.',
        },
        {
          id: 'move-entry',
          title: 'Move an entry to Awards or Training',
          purpose: 'Put a record where it belongs when an activity was really an award or a course.',
          when: 'You logged an award or a completed course as an activity, or Vantage suggests a move on the Activities page.',
          needs: ['Nothing beyond the entry.'],
          steps: [
            { text: 'Open the entry and select **Move to…**.' },
            { text: 'Choose where it belongs, check the fields the new kind of record needs, and confirm the move.' },
          ],
          result: 'The record is now an award or a training entry, on its own page. Nothing moves unless you choose it, and a move can be undone.',
          mistakes: ['Moving work that only mentions a course. Only completed training belongs on the Training page.'],
          troubleshooting: [
            { problem: 'Move to… is not shown.', fix: 'The entry cannot be moved: it is frozen, deleted, or not yours.' },
          ],
          permissions: 'The entry’s owner.',
        },
      ],
    },
    {
      id: 'files-and-evidence',
      title: 'Files and evidence',
      paragraphs: [
        'An entry can carry evidence links, each a web address with a label, and files, such as a signed memorandum or a certificate. Files on an entry are seen by exactly the people who may read the entry; a counseling’s files, only by its Marine, its counselor and those who may open that Marine’s records. By default a file may be up to 10 megabytes, with up to ten files on one entry; your deployment may set other limits, or turn files off and leave evidence links.',
        'Where the deployment has a malware scanner, every file is checked as it is added, and one the scanner finds something in is never kept. **Not scanned** on a file means it was kept without a result; open it only if you know where it came from.',
      ],
      workflows: [
        {
          id: 'add-evidence',
          title: 'Attach a file or add an evidence link',
          purpose: 'Keep the proof of the work with the entry that claims it.',
          when: 'You have a document that backs the entry up, or a link to where the proof is kept.',
          needs: ['The file, within the size your deployment allows, or the web address and a label for it.'],
          steps: [
            { text: 'Open the entry.' },
            { text: 'To attach a file, select **Add** in the **Attachments** panel and choose the file.' },
            { text: 'To add a link, select **Edit**, then **Add link** under **Evidence links**. Enter the web address, its uniform resource locator (URL), in **Link URL** and a name for it in **Link label**, then select **Save changes**.' },
          ],
          result: 'The file is listed under **Attachments**, with its scan result, or the link is listed under **Evidence** on the entry’s page.',
          mistakes: ['Attaching a document with someone else’s personal information. Attach only what the entry needs.'],
          troubleshooting: [
            { problem: 'The Attachments panel says to use evidence links instead.', fix: 'Your deployment has turned files off. Keep the document where your command stores it, and link to it.' },
            { problem: 'The file is refused.', fix: 'It is too large, of a type the deployment does not accept, or the scanner found something in it.' },
          ],
          permissions: 'The entry’s owner. A leader whose role carries Edit others’ records may do the same on an entry shared with their unit, never a private one.',
        },
      ],
    },
    {
      id: 'drafts',
      title: 'Drafts',
      paragraphs: [
        'Many forms offer **Save draft** when you cannot finish them: a goal, an award, a training entry, a task or a personnel change. A form you saved is yours alone, and nothing in it is sent or counted until you finish it. **Records → Drafts** lists everything you started and have not finished, wherever it lives, and each draft opens where you finish it.',
        'A saved form is kept for 90 days after you last saved it, then removed. It says so when it has 14 days left.',
      ],
      workflows: [
        {
          id: 'finish-draft',
          title: 'Finish or discard a draft',
          purpose: 'Complete work you saved to finish later, or clear away what you no longer need.',
          when: 'Today shows drafts waiting on you, or you remember something you started.',
          needs: ['Nothing.'],
          steps: [
            { text: 'Open **Records → Drafts**.' },
            { text: 'Select a draft. It opens in its own form, with what you saved.' },
            { text: 'Finish the form and add it, or discard the draft.' },
          ],
          result: 'A finished draft becomes the record it was meant to be and leaves the list. A discarded one is removed and cannot be brought back; nothing was sent, so nobody else is affected.',
          mistakes: ['Leaving drafts for months. A saved form is removed 90 days after it was last saved.'],
          troubleshooting: [
            { problem: 'A draft you expect is not listed.', fix: 'It was finished or discarded in another window, or removed after 90 days.' },
          ],
          permissions: 'The draft’s author. Nobody else can read a saved form, or an entry drawn from your work. The page also lists a counseling shared for review, which its Marine can read, and a thread shared with a unit, which that unit can read. For these and for a written report, its row says who else can open it.',
        },
      ],
    },
    {
      id: 'import-export',
      title: 'Importing and exporting records',
      paragraphs: [
        '**Records → Activities** has **Import activities** and **Export activities**. The export is a comma-separated values (CSV) file that a spreadsheet opens, and it comes back exactly: each row carries the identifier Vantage gave its entry, so a file you exported, edited and imported again updates your entries rather than duplicating them. Awards, training, counselings and duty each have their own import and export on their page, and **Settings → Your data** imports every kind at once.',
      ],
      workflows: [
        {
          id: 'import-activities',
          title: 'Import activities from a spreadsheet',
          purpose: 'Bring work you kept in a spreadsheet into your record without retyping it.',
          when: 'You start using Vantage with a log kept elsewhere, or you edited an export and want the changes back.',
          needs: ['A CSV file with a header row, such as a file exported from Vantage or saved from a spreadsheet. A tab-separated file also works.'],
          steps: [
            { text: 'Open **Records → Activities** and select **Import activities**.' },
            { text: 'Drop the file on the dialog, or select the box to choose it.' },
            { text: 'Under **Column mapping**, check which column fills each field.' },
            { text: 'Choose **Visibility for imported rows**, and leave **Skip exact duplicates of entries already logged** ticked unless you mean to add them again.' },
            { text: 'Read **Similar rows that will still be added**, if the dialog shows it. It names each row that looks like an entry you already logged. To leave one out, delete its row in the file and choose the file again.' },
            { text: 'Check the rows to import, then select the **Import** button, which counts them.' },
          ],
          result: 'Vantage says how many rows it imported as new, how many it updated and how many exact duplicates it skipped. The entries are listed under Records → Activities.',
          mistakes: ['Importing someone else’s records. Import only your own work; leaders record for others through counseling and duty.'],
          troubleshooting: [
            { problem: 'The file has a header but no rows.', fix: 'Check the file was saved with its data, then choose it again.' },
            { problem: 'The dialog says there is nothing to import after screening.', fix: 'Every row has the same day, start time, title words, action amount and transaction value as an entry you already logged. Clear Skip exact duplicates of entries already logged only if they are genuinely new. A row identical to an entry you already logged is still skipped.' },
          ],
          permissions: 'Everyone, for their own record.',
        },
      ],
    },
  ],
};
