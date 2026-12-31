import { EVERY_READER, type ManualChapter } from '../model.ts';

export const MODULES: ManualChapter = {
  id: 'modules',
  number: 5,
  title: 'Financial management modules',
  readers: EVERY_READER,
  summary: 'The parts of Vantage built for financial management work: the queue of documents, tasks and projects, error reports, correspondence and the desk reference, and which of them a Unit Instance can turn off.',
  sections: [
    {
      id: 'the-modules',
      title: 'The modules and what each holds',
      paragraphs: [
        'The **Work** group of the menu holds the work a Financial Management Resource Analyst (FMRA) does each day. Each page keeps one kind of work, and each links to the others: a thread of correspondence links to the document it is about, and a finished task becomes an entry on your record.',
        'A Unit Instance can turn a module off for all its people. Its pages then leave the menu, and nothing kept in them is lost; turning the module on again brings them back as they were.',
      ],
      table: {
        caption: 'The financial management modules',
        columns: ['Group', 'Page', 'What it holds', 'Can be turned off'],
        rows: [
          ['Work', 'Queue', 'Documents to claim and the documents you hold: unliquidated obligations (ULOs), unmatched transactions (UMTs) and the other conditions a financial report shows. Chapters 7 and 8 explain them.', 'No'],
          ['Work', 'Tasks', 'Your to-dos and the ones assigned to you, each with a status, a priority and a due date.', 'No'],
          ['Work', 'Projects', 'Taskers and projects, with the tasks that roll up to each and how far along they are.', 'Yes'],
          ['Work', 'Error reports', 'Each report of a kind, such as a ULO report, filed as it stood on its day and compared with the one before.', 'Yes'],
          ['Work', 'Correspondence', 'The emails behind the work, kept as threads, linked to what they are about, with the replies still owed.', 'Yes'],
          ['Work', 'Reference', 'The FMRA desk reference: the financial lifecycle, purchase methods, open balances, holds and rejects, and a diagnoser that reads a balance.', 'Yes'],
        ],
      },
    },
    {
      id: 'tasks',
      title: 'Tasks',
      paragraphs: [
        'A task is something you owe: a status (Planned, Active, Waiting or Completed), a priority, a due date and notes. A task can be yours alone, or shared with a unit; a leader whose role carries **Post tasks and projects** assigns shared tasks to members of that unit. When a task is done, log it as an activity so it counts on your record.',
      ],
      screen: 'tasks',
      workflows: [
        {
          id: 'add-task',
          title: 'Add a task',
          purpose: 'Keep track of something you owe, or assign it to a member of your unit.',
          when: 'You are given work that is not a document in the queue, such as a brief to build or a tasker to answer.',
          needs: ['A title that says what is owed, and the due date if there is one.', 'To assign it, the member who will do it.'],
          steps: [
            { text: 'Open **Work → Tasks** and select **New task**.' },
            { text: 'Enter the **Title** and the **Due** date. To give the task to someone else, choose them under **For**, which also shares it with a unit you both belong to.' },
            { text: 'Write what the task needs in **Notes**. When it is for someone else, a note for them is offered too: what they should know to start.' },
            { text: 'To set the **Status**, the **Priority**, the **Project** or who can see it, select **More options**. Who can see it is **Only me**, or **Share with unit** and the unit.' },
            { text: 'Select **Add task**.' },
          ],
          result: 'The message **Task added.** appears and the task is listed. A member you assigned it to is told, and sees it in their own list.',
          mistakes: ['Keeping a task private when a leader needs to see it is in hand. Share it with the unit.'],
          troubleshooting: [
            { problem: 'For is not shown.', fix: 'You may not assign work in any unit, or nobody else is in a unit where you may. Assigning takes a role carrying Post tasks and projects.' },
            { problem: 'You must stop before the task is finished.', fix: 'Select **Save draft**: it keeps the task to you under **Records → Drafts** until you add it.' },
          ],
          permissions: 'Everyone, for their own tasks. Sharing a task with a unit and assigning it take a role in that unit carrying Post tasks and projects.',
        },
        {
          id: 'complete-task',
          title: 'Complete a task and log it as an activity',
          purpose: 'Close a task and turn the finished work into an entry that counts on your record.',
          when: 'You have done what a task asked.',
          needs: ['What came of the work, and any quantity or dollar value, for the entry.'],
          steps: [
            { text: 'Open **Work → Tasks**.' },
            { text: 'Select the circle at the start of the task’s row. Its name to a screen reader is **Complete task**.' },
            { text: 'Select **Log it** on the completed task. Log activity opens with the task’s title in it.' },
            { text: 'Add the result, the quantity and the value, then select **Save activity** (chapter 6).' },
          ],
          result: 'The task shows as completed, and the activity is on your record under **Records → Activities**.',
          mistakes: ['Completing tasks without logging them. A completed task alone does not count toward your reports; the activity does.'],
          troubleshooting: [
            { problem: 'A completed task is not listed.', fix: 'Select **Show completed** to list completed tasks too.' },
            { problem: 'You completed a task by mistake.', fix: 'Select its circle again to reopen it.' },
          ],
          permissions: 'The person who holds the task, and leaders who may edit the unit’s shared work.',
        },
      ],
    },
    {
      id: 'projects',
      title: 'Projects',
      paragraphs: [
        'A project groups the tasks and activities of one effort, such as a tasker or the fiscal year close-out, so its progress shows in one place. It has a status, a priority, a start and a target date, and how far along it is.',
      ],
      workflows: [
        {
          id: 'start-project',
          title: 'Start a project',
          purpose: 'Group the tasks and activities of one effort so its progress rolls up.',
          when: 'A piece of work has several tasks or will take weeks, such as answering a tasker from higher headquarters.',
          needs: ['A name, and the target date if there is one.'],
          steps: [
            { text: 'Open **Work → Projects** and select **New project**.' },
            { text: 'Enter the **Name** and a **Description**, and choose the **Status**, **Priority**, **Start** and **Target** dates.' },
            { text: 'Choose who can see it, as for a task, then select **Add project**.' },
            { text: 'Add tasks to it by choosing it as the **Project** under **More options** on each task.' },
          ],
          result: 'The project is listed with its tasks, how many are done, and its target date.',
          mistakes: ['Creating a project for a single task. A task alone is enough until the work has several parts.'],
          troubleshooting: [
            { problem: 'Projects is not in the menu.', fix: 'Your Unit Instance has turned the Projects module off. Use tasks, or ask your Unit Manager.' },
          ],
          permissions: 'Everyone, for their own projects. A project shared with a unit takes a role there carrying Post tasks and projects.',
        },
      ],
    },
    {
      id: 'correspondence',
      title: 'Correspondence',
      paragraphs: [
        'Correspondence keeps the emails behind the work as threads: one thread for one conversation about one thing, with who it is with, its state, and the date a reply is owed. A thread is linked to the document or task it concerns once that exists. Each thread moves through these states.',
      ],
      table: {
        caption: 'The states of a thread',
        columns: ['State', 'What it means'],
        rows: [
          ['Draft', 'Written, not sent.'],
          ['Sent', 'It went out.'],
          ['Awaiting reply', 'Sent, and nothing has come back.'],
          ['Response received', 'Somebody replied. It may not have answered anything.'],
          ['KSD received', 'The key supporting documentation (KSD) asked for arrived.'],
          ['Resolved', 'The matter is closed.'],
        ],
      },
      workflows: [
        {
          id: 'start-thread',
          title: 'Start a correspondence thread',
          purpose: 'Keep a request you are sending, and the reply it is waiting on, in one place.',
          when: 'You send a request by email, such as asking a vendor or another office for supporting documents.',
          needs: ['A subject, and who it is with.', 'The date a reply is owed, if one is.'],
          steps: [
            { text: 'Open **Work → Correspondence** and select **New thread**.' },
            { text: 'Enter the **Subject** and who it is with in **Who it is with**.' },
            { text: 'In **Follow up on**, enter the date a reply is owed. Leave it blank if nothing is owed back.' },
            { text: 'Choose **Who can see it**: My unit shares it with every member of the unit you choose, and Only me keeps it to you. Then select **Start thread**.' },
          ],
          result: 'The message **Thread started.** appears and the thread is listed. A thread with a follow-up date shows when the reply is owed. A thread you start begins as Draft. Open it to record what you sent, which moves it to Sent, to bring in an email saved as an .eml file with **Import .eml**, or to move it to its next state.',
          mistakes: ['Putting several matters in one thread. Keep one thread for one conversation, so its state means something.'],
          troubleshooting: [
            { problem: 'Correspondence is not in the menu.', fix: 'Your Unit Instance has turned the Correspondence module off.' },
          ],
          permissions: 'Everyone, for their own threads. A thread shared with a unit is read by every member of that unit, whatever their role. Only the person who started it, or someone whose role there carries Edit others’ records, can add to it or move it.',
        },
      ],
    },
    {
      id: 'reference',
      title: 'The desk reference',
      paragraphs: [
        '**Work → Reference** is the FMRA desk reference, marked as a training reference and not current policy. Its tabs cover the financial lifecycle, the purchase methods and the evidence each needs, open balances, holds, rejects and UMTs, the roles and authority involved, financial data, a glossary, and the reference’s sources and limits. Its **Diagnose** tab reads one document’s figures and opens the balance as a document; chapter 8 explains it.',
      ],
      screen: 'reference',
      workflows: [
        {
          id: 'use-reference',
          title: 'Look something up in the desk reference',
          purpose: 'Check a term, a purchase method or what an open balance means while you work.',
          when: 'You meet a term or a condition you are not sure of, such as a Military Interdepartmental Purchase Request (MIPR) acceptance or a hold.',
          needs: ['The word or subject you are looking for.'],
          steps: [
            { text: 'Open **Work → Reference**.' },
            { text: 'Choose the tab for the subject, such as **Purchase methods** or **Glossary**.' },
            { text: 'To find a term from anywhere, press `Ctrl`+`K` and type it: reference entries appear among the results.' },
          ],
          result: 'The reference shows the subject, with the source it is drawn from.',
          mistakes: ['Treating the reference as current policy. It is a training reference; where it and current policy differ, policy wins.'],
          troubleshooting: [
            { problem: 'Reference is not in the menu.', fix: 'Your Unit Instance has turned the Reference module off.' },
          ],
          permissions: 'Everyone in a Unit Instance that offers the module.',
        },
      ],
    },
  ],
};
