import { EVERY_READER, type ManualChapter } from '../model.ts';

const HOLDER = 'Whoever holds the case records on it. Claiming takes a role carrying Claim work; recording a step needs only that you hold the case. Leaders whose role carries Reassign work move cases between people.';

export const TRANSACTIONS: ManualChapter = {
  id: 'transactions',
  number: 7,
  title: 'Working with transactions',
  readers: EVERY_READER,
  summary: 'How transactions become cases in the work queue, how to find and claim them, how a case follows its procedure step by step, and how to hand one off or close it out.',
  sections: [
    {
      id: 'cases',
      title: 'Cases and the work queue',
      paragraphs: [
        'Each transaction that needs work, such as an unliquidated obligation (ULO) or an unmatched transaction (UMT) on a report, is a case in **Work → Queue**. A case carries the figures from the row it came from, the unit it belongs to, who holds it, its stage, its due date, and the sealed history of everything recorded on it. Figures that came from an imported sheet stay read-only for everyone; what people find and do is recorded beside them.',
        'Cases come into the queue from a spreadsheet the unit imports (chapter 8), from the desk reference’s diagnoser, or one at a time. The queue lists them for the units you belong to; its filters narrow the list, and a set of filters can be saved as a view to come back to.',
      ],
      screen: 'queue',
      table: {
        caption: 'The stages of a case',
        columns: ['Stage', 'What it means'],
        rows: [
          ['Not started', 'Nobody has recorded anything yet.'],
          ['Researching', 'Someone is finding out what happened.'],
          ['Ready for action', 'The cause is known and the correction can be made.'],
          ['Submitted', 'The correction has been sent, such as a request to another office or a change in the system.'],
          ['Waiting', 'It waits on someone else, such as a reply or a posting.'],
          ['Blocked', 'Something stops it, and the case says what.'],
          ['Verification required', 'The correction must be checked in the system before the case can close.'],
          ['Resolved', 'Closed out.'],
          ['Not applicable', 'Closed because it was never a problem to work.'],
        ],
      },
      workflows: [
        {
          id: 'find-claim-case',
          title: 'Find and claim a case',
          purpose: 'Take a case so everyone can see you are working it, and nobody works it twice.',
          when: 'You start work on a case from the queue, or a leader tells you to take one.',
          needs: ['The case’s document number or reference, or the filters that find it.'],
          steps: [
            { text: 'Open **Work → Queue**. The line under the title says how many cases the view holds and how many you hold.' },
            { text: 'Narrow the list with the buttons above it, such as **Open to claim** or **Overdue**, or select **Filter** to choose a **Procedure**, a **State** or **Who is holding it**. To find one case, type its document number in the search box.' },
            { text: 'Select **Claim** on the case’s row, or open the case and select **Claim** at its top.' },
          ],
          result: 'The message **It is yours. It is on your assigned list now.** appears, and the case shows you as its holder. Claiming alone is not credit for anything; what you record on the case is.',
          mistakes: ['Claiming many cases at once and leaving them. Claim what you will work now; a claimed case waits on you.'],
          troubleshooting: [
            { problem: 'Claim is not shown.', fix: 'Someone already holds the case, or your role in its unit does not carry Claim work.' },
            { problem: 'The case you expect is not listed.', fix: 'A filter hides it, or it belongs to a unit you are not in. Clear the filters, then search for its number.' },
          ],
          permissions: HOLDER,
        },
        {
          id: 'save-view',
          title: 'Save a view of the queue',
          purpose: 'Come back to the same filters, sort and search in one step.',
          when: 'You check the same slice of the queue every day, such as overdue cases nobody has claimed.',
          needs: ['The filters you want, set on the queue.'],
          steps: [
            { text: 'Open **Work → Queue** and set the filters, the sort and any search.' },
            { text: 'Select **Save this view**.' },
            { text: 'Give it a **Name**, such as `Overdue and unclaimed`. Turn on **Share this view** to offer it to your unit.' },
            { text: 'Select **Save view**.' },
          ],
          result: 'The message **View saved.** appears. The view is listed under **Saved views** at the top of the queue.',
          mistakes: ['Saving a view with a search for one document. Save filters you will use again; search for single cases.'],
          troubleshooting: [
            { problem: 'The saved view shows different cases from before.', fix: 'A view keeps the filters, not the cases: it lists what matches them today.' },
          ],
          permissions: 'Everyone who can open the queue.',
        },
      ],
    },
    {
      id: 'working-a-case',
      title: 'Working a case under its procedure',
      paragraphs: [
        'A procedure is the method for one kind of case, step by step, with the evidence each step needs. Put a case under a procedure and the case shows its **Next step**: what to do, when the step is done, what it needs, and where in the system to look. Each step you record is credited to you under **Records → Contributions** as you record it, so the work and the evidence of the work are the same keystroke.',
        'Each procedure names where it comes from, and the case weighs that source when it advises you. The procedures Vantage holds are listed in the table. A Unit Instance may also keep its own case guidance, its approved command standing operating procedures (SOPs) and validated subject matter expert (SME) workflows, which cases weigh as sources.',
      ],
      screen: 'case',
      table: {
        caption: 'The procedures',
        columns: ['Procedure', 'What starts it', 'Source'],
        rows: [
          ['2-Way UMT', 'A two-way match where an order’s open quantity is below the quantity the disbursing system shows.', 'A validated SME workflow'],
          ['UMT', 'A payment appears on the Unmatched Transactions report: it did not match or post to the record it was meant for.', 'The Financial Management Resource Analyst Course (FMRAC) training reference'],
          ['OCMT', 'A report shows an open commitment (OCMT): a requisition amount not yet covered by an obligation.', 'The FMRAC training reference'],
          ['UDOU', 'An undelivered order, unpaid (UDOU): an obligation not yet followed by receipt and payment.', 'The FMRAC training reference'],
          ['DOU', 'A delivered order, unpaid (DOU): a delivered amount without the posted payment.', 'The FMRAC training reference'],
          ['OTO', 'An outstanding travel order (OTO): a Defense Travel System (DTS) obligation without full posted payment.', 'The FMRAC training reference'],
          ['Hold', 'An invoice appears on the Invoices on Hold report.', 'The FMRAC training reference'],
          ['Reject', 'A transaction was returned to its feeder system after failing a financial check.', 'The FMRAC training reference'],
          ['Interface', 'A supply or fuel transaction failed to post and appears on the Interface Error report.', 'The FMRAC training reference'],
          ['De-obligation', 'Research shows part or all of an obligation is no longer needed.', 'A validated SME workflow'],
          ['Partial liquidation', 'A payment posted for less than the obligation, and a balance remains.', 'A validated SME workflow'],
          ['Closeout', 'Everything on an award is delivered and the final invoice is paid, or should be.', 'A validated SME workflow'],
        ],
      },
      workflows: [
        {
          id: 'apply-procedure',
          title: 'Put a case under a procedure',
          purpose: 'Give a case its method, so it shows each step and the evidence the step needs.',
          when: 'A case has no procedure, or the one the import chose from the row’s words alone needs confirming.',
          needs: ['The kind of problem the case is, from its figures and its report.'],
          steps: [
            { text: 'Open the case and claim it.' },
            { text: 'Under **Work this under a procedure**, choose the procedure that fits.' },
            { text: 'If the import already chose one, read why, then confirm it or choose another.' },
          ],
          result: 'The message **The case now follows its procedure.** appears, or **Confirmed. The diagnosis now builds on this procedure.** for a choice you confirmed, and **Next step** shows the first step to do.',
          mistakes: ['Accepting a procedure the import read from the row’s words alone. Words on a row are a lead, not a reading of the figures; confirm it against them.'],
          troubleshooting: [
            { problem: 'The case says the figures do not support the procedure.', fix: 'The figures point elsewhere. Read the diagnosis (chapter 8) and choose the procedure it supports.' },
          ],
          permissions: HOLDER,
        },
        {
          id: 'record-step',
          title: 'Record what you did on a case',
          purpose: 'Keep each step on the case’s record, with its evidence, and credit it to you.',
          when: 'You have done a step: researched a document, made a correction, checked a posting.',
          needs: ['What you did and what you found, and the figures or evidence the step asks for.'],
          steps: [
            { text: 'Open the case you hold. **Next step** says what to do and when it is done.' },
            { text: 'Do the step in the system, then return to the case.' },
            { text: 'Under **Record what you did**, write it in **What did you do?**. A decision, a verification or a funds check has its own button: **Record the decision**, **Record the verification** or **Record the check**.' },
            { text: 'A calculation step works its figure out from the case, such as with **Calculate the open residual**. To check yourself, enter **Your figure first** before you select it.' },
            { text: 'To keep the step on your own record too, tick **Also add this to my own record**.' },
            { text: 'If the step finishes the work, tick **This closes it out**. Then select **Record it**.' },
          ],
          result: 'The message **Recorded.** appears, or **Recorded, and added to your own record.** The step is in the case’s history for good, and **Next step** moves on.',
          mistakes: [
            'Recording a funds check as if it obligated funds. A passed funds check does not obligate funds.',
            'Closing a case before the correction is verified in the system. Record the verification first.',
          ],
          troubleshooting: [
            { problem: 'A step says the decision recorded on the case rules it out.', fix: 'A decision made earlier means the step does not apply. Select **Go to the decision** to read it, or **Back to the next step**.' },
            { problem: 'A notice says the source sheet changed after the case was picked up.', fix: 'A reimport changed the row. Read the changed values in the history, then select **I have reviewed it**. Research you recorded was not touched.' },
          ],
          permissions: HOLDER,
        },
        {
          id: 'hand-off-case',
          title: 'Release or hand off a case',
          purpose: 'Give a case back to the queue, or to the person who should finish it.',
          when: 'You cannot finish a case, you are leaving, or a leader moves work between people.',
          needs: ['To hand off, the person taking it, and a note telling them where it stands.'],
          steps: [
            { text: 'Open the case. To give it back to the queue, select **Release**.' },
            { text: 'To hand it to someone, select **Hand off**, choose the person and write where it stands.' },
            { text: 'To move several cases at once, select them in **Work → Queue** with **Select work**, then **Update selected**. Choose **Claim for myself**, **Release to the queue** or **Assign or hand off**, and select **Preview changes** before you apply them.' },
          ],
          result: 'A released case shows **Released back to the queue.** and has no holder. A handed-off case shows its new holder, who is told. The bulk change lists each case it could not change and why.',
          mistakes: ['Releasing a case without recording what you found. Record your steps first, so the next person starts where you stopped.'],
          troubleshooting: [
            { problem: 'The person is not offered.', fix: 'Only members of the case’s unit who may claim work can take it.' },
            { problem: 'Some cases in a bulk change were not changed.', fix: 'They changed meanwhile, or you may not change them. They stay selected; review them and preview again.' },
          ],
          permissions: 'The holder releases or hands off their own case. Moving someone else’s takes a role carrying Reassign work.',
        },
      ],
    },
  ],
};
