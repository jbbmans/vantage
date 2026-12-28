import { EVERY_READER, type ManualChapter } from '../model.ts';

const HOLDER = 'Whoever holds the document records on it. Claiming takes a role carrying Claim work; recording a step needs only that you hold the document. Leaders whose role carries Reassign work move documents between people.';

export const TRANSACTIONS: ManualChapter = {
  id: 'transactions',
  number: 7,
  title: 'Working with transactions',
  readers: EVERY_READER,
  summary: 'How transactions become documents in the work queue, how to find and claim them, how a document follows its procedure step by step, and how to hand one off or close it out.',
  sections: [
    {
      id: 'cases',
      title: 'Documents and the work queue',
      paragraphs: [
        'Each transaction that needs work, such as an unliquidated obligation (ULO) or an unmatched transaction (UMT) on a report, is a document in **Work → Queue**. A document carries the figures from the row it came from, the unit it belongs to, who holds it, its stage, its due date, and the sealed history of everything recorded on it. Figures that came from an imported sheet stay read-only for everyone; what people find and do is recorded beside them.',
        'Documents come into the queue from a spreadsheet the unit imports (chapter 8), from the desk reference’s diagnoser, or one at a time. The queue lists them for the units you belong to; its filters narrow the list, and a set of filters can be saved as a view to come back to.',
      ],
      screen: 'queue',
      table: {
        caption: 'The stages of a document',
        columns: ['Stage', 'What it means'],
        rows: [
          ['Not started', 'Nobody has recorded anything yet.'],
          ['Researching', 'Someone is finding out what happened.'],
          ['Ready for action', 'The cause is known and the correction can be made.'],
          ['Submitted', 'The correction has been sent, such as a request to another office or a change in the system.'],
          ['Waiting', 'It waits on someone else, such as a reply or a posting.'],
          ['Blocked', 'Something stops it, and the document says what.'],
          ['Verification required', 'The correction must be checked in the system before the document can close.'],
          ['Resolved', 'Closed out.'],
          ['Not applicable', 'Closed because it was never a problem to work.'],
        ],
      },
      workflows: [
        {
          id: 'find-claim-case',
          title: 'Find and claim a document',
          purpose: 'Take a document so everyone can see you are working it, and nobody works it twice.',
          when: 'You start work on a document from the queue, or a leader tells you to take one.',
          needs: ['The document number or reference, or the filters that find it.'],
          steps: [
            { text: 'Open **Work → Queue**. The line under the title says how many documents the view holds and how many you hold. To see more documents at once, tick **Compact rows** under the list: each document takes one line.' },
            { text: 'Narrow the list with the buttons above it, such as **Open to claim** or **Overdue**, or select **Filter** to choose a **Procedure**, a **Stage** or **Who is holding it**. To find one document, type its document number in the search box.' },
            { text: 'Select **Claim** on the document’s row, or open the document and select **Claim** at its top. On **Today**, each document under **Open to claim** has the same button.' },
          ],
          result: 'On the queue and on **Today**, a message says **You picked up** and which document, then **It is on your assigned list now.** On the document’s own page it says **It is yours. It is on your assigned list now.** The document shows you as its holder. Claiming alone is not credit for anything; what you record on the document is.',
          mistakes: ['Claiming many documents at once and leaving them. Claim what you will work now; a claimed document waits on you.'],
          troubleshooting: [
            { problem: 'Claim is not shown.', fix: 'Someone already holds the document, or your role in its unit does not carry Claim work.' },
            { problem: 'The document you expect is not listed.', fix: 'A filter hides it, or it belongs to a unit you are not in. Clear the filters, then search for its number.' },
          ],
          permissions: HOLDER,
        },
        {
          id: 'save-view',
          title: 'Save a view of the queue',
          purpose: 'Come back to the same filters, sort and search in one step.',
          when: 'You check the same slice of the queue every day, such as overdue documents nobody has claimed.',
          needs: ['The filters you want, set on the queue.'],
          steps: [
            { text: 'Open **Work → Queue** and set the filters, the sort and any search.' },
            { text: 'Select **Save this view**.' },
            { text: 'Give it a **Name**, such as `Overdue and unclaimed`. Turn on **Share this view** to offer it to your unit.' },
            { text: 'Select **Save view**.' },
          ],
          result: 'The message **View saved.** appears. The view is listed under **Saved views** at the top of the queue.',
          mistakes: ['Saving a view with a search for one document. Save filters you will use again; search for single documents.'],
          troubleshooting: [
            { problem: 'The saved view shows different documents from before.', fix: 'A view keeps the filters, not the documents: it lists what matches them today.' },
          ],
          permissions: 'Everyone who can open the queue.',
        },
      ],
    },
    {
      id: 'working-a-case',
      title: 'Working a document under its procedure',
      paragraphs: [
        'A procedure is the method for one kind of document, step by step, with the evidence each step needs. Put a document under a procedure and the document shows its **Next step**: what to do, when the step is done, what it needs, and where in the system to look. Each step you record is credited to you under **Records → Contributions** as you record it, so the work and the evidence of the work are the same keystroke.',
        'The procedures Vantage holds are listed in the table. Each shows on the document how far it has been checked, and the document weighs that when it advises you (chapter 8). A Unit Instance may also keep its own document guidance, such as its approved command standing operating procedures (SOPs) and validated subject matter expert (SME) workflows, which documents weigh above a training reference.',
      ],
      screen: 'case',
      table: {
        caption: 'The procedures',
        columns: ['Procedure', 'What starts it'],
        rows: [
          ['2-Way UMT', 'A two-way match where an order’s open quantity is below the quantity the disbursing system shows.'],
          ['UMT', 'A payment appears on the Unmatched Transactions report: it did not match or post to the record it was meant for.'],
          ['OCMT', 'A report shows an open commitment (OCMT): a requisition amount not yet covered by an obligation.'],
          ['UDOU', 'An undelivered order, unpaid (UDOU): an obligation not yet followed by receipt and payment.'],
          ['DOU', 'A delivered order, unpaid (DOU): a delivered amount without the posted payment.'],
          ['OTO', 'An outstanding travel order (OTO): a Defense Travel System (DTS) obligation without full posted payment.'],
          ['Hold', 'An invoice appears on the Invoices on Hold report.'],
          ['Reject', 'A transaction was returned to its feeder system after failing a financial check.'],
          ['Interface', 'A supply or fuel transaction failed to post and appears on the Interface Error report.'],
          ['De-obligation', 'Research shows part or all of an obligation is no longer needed.'],
          ['Partial liquidation', 'A payment posted for less than the obligation, and a balance remains.'],
          ['Closeout', 'Everything on an award is delivered and the final invoice is paid, or should be.'],
        ],
      },
      workflows: [
        {
          id: 'apply-procedure',
          title: 'Put a document under a procedure',
          purpose: 'Give a document its method, so it shows each step and the evidence the step needs.',
          when: 'A document has no procedure, or the one the import chose from the row’s words alone needs confirming.',
          needs: ['The kind of problem the document is, from its figures and its report.'],
          steps: [
            { text: 'Open the document and claim it.' },
            { text: 'If the page says **This looks like** the right procedure, select **Use it**. Otherwise turn on **Extended view** in the document’s heading, choose the procedure that fits under **Work this under a procedure**, and select **Apply**.' },
            { text: 'If the import already chose one from the row’s words alone, turn on **Extended view** and find **Confirm the issue type**. Select **Confirm**, or choose another and select **Apply**.' },
          ],
          result: 'The message **The document now follows its procedure.** appears, or **Confirmed. The diagnosis now builds on this procedure.** for a choice you confirmed, and **Next step** shows the first step to do.',
          mistakes: ['Accepting a procedure the import read from the row’s words alone. Words on a row are a lead, not a reading of the figures; confirm it against them.'],
          troubleshooting: [
            { problem: 'The document says the figures do not support the procedure.', fix: 'The figures point elsewhere. Read the diagnosis (chapter 8) and choose the procedure it supports.' },
          ],
          permissions: HOLDER,
        },
        {
          id: 'record-step',
          title: 'Record what you did on a document',
          purpose: 'Keep each step on the document’s record, with its evidence, and credit it to you.',
          when: 'You have done a step: researched a document, made a correction, checked a posting.',
          needs: ['What you did and what you found, and the figures or evidence the step asks for.'],
          steps: [
            { text: 'Open the document you hold. On one under a procedure, **Next step** is the first thing under the document’s heading: it says what to do, and its form is where you record it. **How to do this** under it says why, and when the step is done.' },
            { text: 'Select **Copy** beside the document number at the top of the document, look the document up in the system and do the step there, then return to the document.' },
            { text: 'Fill in the step’s form and select its button. By the kind of step, that is **Record what you found**, **Record the decision**, **Record as prepared** or **Record as submitted**, **Record the check**, **Record the verification** or, for what the system shows, **Record it**.' },
            { text: 'A calculation step works its figure out from the document, such as with **Calculate the open residual**. To check yourself, enter **Your figure first** before you select it.' },
            { text: 'A document with no procedure has the form **What did you do?** instead. Write what you did under **What happened**. An entry on your own record is made with it unless you clear **Also add this to my own record**. If the work is finished and **This closes it out** is offered, tick it. Then select **Record what you did**.' },
          ],
          result: 'A message says what was recorded, such as **Decision recorded.**; with no procedure it is **Recorded.** or **Recorded, and added to your own record.** What you recorded is in the document’s history for good. Under a procedure, **Next step** moves on with the cursor in its first box.',
          mistakes: [
            'Recording a funds check as if it obligated funds. A passed funds check does not obligate funds.',
            'Closing a document before the correction is verified in the system. Record the verification first.',
          ],
          troubleshooting: [
            { problem: 'A step says the decision recorded on the document rules it out.', fix: 'A decision made earlier means the step does not apply. Select **Go to the decision** to read it, or **Back to the next step**.' },
            { problem: 'A notice says the source sheet changed after the document was picked up.', fix: 'A reimport changed the row. Read the changed values in the history, which **Extended view** shows, then select **I have reviewed it**. Research you recorded was not touched.' },
          ],
          permissions: HOLDER,
        },
        {
          id: 'hand-off-case',
          title: 'Release or hand off a document',
          purpose: 'Give a document back to the queue, or to the person who should finish it.',
          when: 'You cannot finish a document, you are leaving, or a leader moves work between people.',
          needs: ['To hand off, the person taking it. A note telling them where it stands helps when the work is part done; it is optional.'],
          steps: [
            { text: 'Open the document. To give it back to the queue, select **Release**.' },
            { text: 'To hand it to someone, select **Hand off**, choose the person and, if it helps them, write where it stands.' },
            { text: 'To do the same without opening the document, find its row in **Work → Queue**, select the name under **Held by** and choose who takes it.' },
            { text: 'To assign several documents at once, tick the box on each row in **Work → Queue**, or the box in the heading for every row on the page, then select **Assign to** and choose a name. One change takes up to 100 documents. To hand out more, start from **Open to claim**: with more than 100 ticked, select **Keep the first 100** and assign those. They leave that list, so tick the box in the heading again for the rest. **Copy** beside **Assign to** copies the ticked rows, ready to paste into a spreadsheet.' },
            { text: 'To claim or release several, or to assign them with a note, select **Update selected** instead. Choose **Claim for myself**, **Release to the queue** or **Assign or hand off**, and select **Preview changes** before you apply them.' },
          ],
          result: 'A released document shows **Released back to the queue.** and has no holder. A handed-off document shows its new holder, who is told. The bulk change lists each document it could not change and why.',
          mistakes: ['Releasing a document without recording what you found. Record your steps first, so the next person starts where you stopped.'],
          troubleshooting: [
            { problem: 'The person is not offered.', fix: 'Only members of the document’s unit who may claim work can take it.' },
            { problem: 'Some documents in a bulk change were not changed.', fix: 'They changed meanwhile, or you may not change them. They stay selected; review them and preview again.' },
          ],
          permissions: 'The holder releases or hands off their own document. Moving someone else’s takes a role carrying Reassign work.',
        },
      ],
    },
  ],
};
