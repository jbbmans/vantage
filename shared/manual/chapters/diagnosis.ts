import { EVERY_READER, type ManualChapter } from '../model.ts';

export const DIAGNOSIS: ManualChapter = {
  id: 'diagnosis',
  number: 8,
  title: 'Identifying and resolving transaction issues',
  readers: EVERY_READER,
  summary: 'How Vantage diagnoses a document and how far to trust it, how to answer its recommendations, how to read a balance with the diagnoser, how to bring a unit’s spreadsheet of work into the queue, how to compare one error report with the last, and how a leader keeps a solved document as an example.',
  sections: [
    {
      id: 'how-a-case-is-diagnosed',
      title: 'How a document is diagnosed',
      paragraphs: [
        'Every document has a **Diagnosis**, shown on its page once **Extended view** is turned on in its heading. It is worked out by rules from what is on the document and on file; no artificial intelligence writes it. Its statements fall under twelve headings: Issue type, Probable cause, Missing information, Research needed, Systems to inspect, Calculations, Corrective action, Supporting documents, Approvals, Downstream effects, Verification and Resolution criteria. Each statement says how it is known, and each recommendation names its source.',
        'Where sources disagree, the diagnosis weighs them in this order: official policy first, then official system guidance, an approved command standing operating procedure (SOP), which binds its own command only, a validated subject matter expert (SME) workflow, the Financial Management Resource Analyst Course (FMRAC) training reference, a validated earlier document, an SME walkthrough not yet validated, feedback someone gave on an earlier document, and inference last.',
        'The diagnosis ends with its **Confidence**, high, moderate or low, with the reasons under **Why this confidence**, and the **Next action**. Confidence is high only when the document’s issue is known exactly, from a procedure a person or the import applied or from the report’s own error label, its cause has been decided, nothing it asks for is unknown, and a source no lower than a validated SME workflow speaks to it. It is low while nothing, or only the words on the document, names the issue.',
      ],
      table: {
        caption: 'How each statement is known',
        columns: ['Label', 'What it means'],
        rows: [
          ['Known fact', 'On the record: imported from the sheet, read from a system, or recorded by a person.'],
          ['Derived value', 'Worked out by Vantage from known facts. The arithmetic or the comparison is shown.'],
          ['Recommendation', 'What a source on file says to do. Its source and rank are shown beside it.'],
          ['Unknown', 'Not on the record yet. A blank or a dash is never read as zero.'],
          ['Human decision required', 'A person decides this. Vantage never does.'],
        ],
      },
      workflows: [
        {
          id: 'read-diagnosis',
          title: 'Read a document’s diagnosis',
          purpose: 'Know what the document’s figures show, what is still unknown, and what to do next.',
          when: 'You open a document to work it, or before you choose its procedure.',
          needs: ['Nothing beyond the document.'],
          steps: [
            { text: 'Open the document from **Work → Queue** and turn on **Extended view** in its heading; the browser keeps it on for every document. The **Diagnosis** is then on the page.', screen: 'case-diagnosis' },
            { text: 'Open each heading to read its statements with their labels: what is known, what is worked out, what is recommended and by which source, what is unknown, and what a person must decide.' },
            { text: 'Read **Confidence**, the reasons under **Why this confidence**, and **Next action**.' },
            { text: 'Fill in what is unknown by recording what the system shows on the document (chapter 7). The diagnosis is worked out again from what you record.' },
          ],
          result: 'You know where the document stands and what to do next, and which statements rest on facts and which on guidance.',
          mistakes: ['Acting on a recommendation at low confidence without checking the figures it rests on. The reasons say what is missing; resolve that first.'],
          troubleshooting: [
            { problem: 'A heading says Nothing to say yet.', fix: 'The document holds too little for that part. Record what the system shows, or put the document under a procedure.' },
            { problem: 'A recommendation is marked as inference.', fix: 'Vantage read it from the words on the document. Treat it as a lead to check, never as policy, until a procedure is applied.' },
          ],
          permissions: 'Everyone who may open the document.',
        },
        {
          id: 'answer-recommendation',
          title: 'Accept, reject or correct a recommendation',
          purpose: 'Tell the next person who meets a document like this one whether a recommendation fitted.',
          when: 'You have worked a unit’s document and found that a recommendation in its diagnosis was right, wrong, or needed other words.',
          needs: ['For a rejection, why it does not fit, if you can say. For a correction, the wording you would have given, in up to 1,000 characters.'],
          steps: [
            { text: 'Open the document, turn on **Extended view** in its heading, and find the recommendation under its own heading in the **Diagnosis**.' },
            { text: 'Select **Accept this recommendation**, **Reject this recommendation** or **Correct this recommendation**.' },
            { text: 'For a rejection, write **Why it does not fit** if you can. For a correction, write **What it should say**.' },
            { text: 'Select **Save**.' },
          ],
          result: 'The message **Feedback kept with the document. The next document like this one sees it as a lead.** appears. On the next like document the recommendation shows what people said about it, ranked just above inference however often it was said.',
          mistakes: ['Correcting a recommendation to say what the command’s own procedure says. Feedback is a lead; ask a Unit Manager to put the procedure on file so it speaks with its proper rank.'],
          troubleshooting: [
            { problem: 'The buttons are not offered.', fix: 'Feedback is kept for a unit’s documents, by the people who work the document or who may edit its detail. A private document takes none.' },
          ],
          permissions: 'The people who work a unit’s document, and people whose role in the unit carries Edit work detail.',
        },
      ],
    },
    {
      id: 'diagnoser',
      title: 'Reading a balance with the diagnoser',
      paragraphs: [
        'The desk reference’s **Diagnose** tab reads one document’s figures as a report shows them, its commitment, obligation, delivered and paid amounts, and says which conditions are open on it. With **Read it yourself first** turned on, you name the open conditions before the reading is shown, so the diagnoser teaches as well as answers. From the reading, **Work it as a document** opens the balance in the queue under the procedure that fits.',
      ],
      workflows: [
        {
          id: 'diagnose-balance',
          title: 'Diagnose a balance and open it as a document',
          purpose: 'Find out what an open balance means, and start working it under the right procedure.',
          when: 'A document shows a balance you need to understand, before it is in the queue.',
          needs: ['One document’s figures from the report: the commitment, obligation, delivered and paid amounts, for the same document, line and scope.', 'The purchase method and the age of the balance in days, if you know them, and the document number to open a document.'],
          steps: [
            { text: 'Open **Work → Reference**. It opens on **Diagnose**.' },
            { text: 'Under **Diagnose a balance**, choose the **Purchase method**, or leave it as **Not known**.' },
            { text: 'Enter **Commitment**, **Obligation**, **Delivered** and **Paid** as the report shows them. Tick **Not shown** beside any figure the report gives as a dash, rather than entering zero. Add the **Age (days)** and the **Exact report error** if you have them.' },
            { text: 'If **Read it yourself first** is on, pick every condition you think is open under **Your read first**, then select **Show the reference’s reading**.' },
            { text: 'Read the reading. To work the balance, enter the **Document number** under **Work it as a document**, choose **Where it goes**, and select **Open the document**.' },
          ],
          result: 'The reading shows which conditions are open and what to check first. **Open the document** opens it under the procedure that fits, in your hands, with the figures recorded as you entered them or the procedure’s steps ready.',
          mistakes: ['Entering zero for a figure the report shows as a dash. A dash is no amount, which is not the same as zero, and reading it as zero gives a wrong reading.'],
          troubleshooting: [
            { problem: 'Your reading and the reference’s differ.', fix: 'Read the reference’s reasons, then work through **The reference’s eight examples** to see each condition.' },
            { problem: 'Where it goes offers only Private to me.', fix: 'Opening a document for a unit takes Post tasks and projects there. Open it as your own, or ask a leader.' },
          ],
          permissions: 'Everyone in a Unit Instance that offers the Reference. Opening the document for a unit takes Post tasks and projects there; **Private to me** is always offered.',
        },
      ],
    },
    {
      id: 'importing-work',
      title: 'Bringing work in from a spreadsheet',
      paragraphs: [
        '**Import work** on **Work → Queue** brings the spreadsheet a unit works from into the queue as documents. Vantage reads workbooks and delimited text, and keeps the file exactly as uploaded. It reads the file and never runs it: macros are never run, formulas are read as the value the spreadsheet saved, and links to other files are not followed. You see exactly what would happen before anything is written.',
        'Importing the same file again, for the same unit, creates no duplicate documents: each row is matched by the column you chose to identify it. Vantage refuses a row whose identifier a spreadsheet stored in scientific notation, made too long to hold exactly, or replaced with an error, and says which rows and why.',
      ],
      screen: 'import-work',
      workflows: [
        {
          id: 'import-work',
          title: 'Import work from a spreadsheet',
          purpose: 'Bring a unit’s list of transactions into the queue as documents, each with its figures and diagnosis.',
          when: 'The unit receives a report or keeps a tracker of transactions to work, such as a weekly list of unliquidated obligations (ULO).',
          needs: ['The workbook or text file.', 'The column that identifies each row, such as the document number, and which columns hold the figures.'],
          steps: [
            { text: 'Open **Work → Queue** and select **Import work**. Dropping the file anywhere on the queue opens the same window with the file already being read.' },
            { text: 'Under **Who is this work for**, choose the unit, or **Just me** to keep it to yourself. Then select **Choose a file, or drop one here** and pick the spreadsheet.' },
            { text: 'A file with one sheet, its headings on row 1, and columns Vantage knows as the identifier and as what the work is goes straight to **Here is exactly what will happen**. A note there says how the sheet was read and who the work is for. If that is right, go to the last three steps. If not, select **Change how it is read** or **Change who it is for**.' },
            { text: 'For any other file, choose the **Sheet** and its **Heading row**, the row that names the columns, then select **Next**.' },
            { text: 'Under **Which column identifies each row**, choose the column, such as the document number, and a **Second identifying column** if one is not enough.' },
            { text: 'Say what each other column holds, such as **Obligation amount**, **Paid (disbursed) amount** or **Due date**. Anything you do not map is still kept with the row.' },
            { text: 'Under **Put new rows under a procedure**, choose a procedure, **Choose per row from its figures and text**, or none. Then select **Preview**.' },
            { text: 'Read **Here is exactly what will happen**, including **Rows to check**, then select the **Import** button, which counts the rows.' },
            { text: 'Under **Imported**, read **Rows to check** again if it is there: it lists the rows Vantage skipped and the fields it left blank, each with its reason. Note the rows to fix. To see the list again after the window closes, choose the same file in **Import work** and read it the same way: the preview lists it before anything is written.' },
            { text: 'Select **Open the queue**.' },
          ],
          result: 'The new documents are in the queue, each with its full diagnosis in **Extended view**. Rows already imported are updated or left unchanged, never duplicated, and rows Vantage skipped are listed with the reason, before the import and again under **Imported**.',
          mistakes: [
            'Importing for the wrong unit. A file imported for one unit and again for another makes two sets of documents.',
            'Letting a spreadsheet program reformat document numbers. Format the column as text before saving, then export the file again.',
          ],
          troubleshooting: [
            { problem: 'Rows are refused because their identifiers were damaged.', fix: 'The spreadsheet stored them in scientific notation, rounded them, or replaced them with an error. Fix the column in the source, export again and reimport.' },
            { problem: 'The sheet says it is larger than Vantage reads in one pass.', fix: 'Only the first rows are shown and imported. Split the sheet and import the rest as a second file.' },
            { problem: 'A due date or an amount came in blank.', fix: 'It was written in a way that could mean more than one thing, and **Rows to check** said so before the import and again under **Imported**. A date of numbers is read month first (12/30/2026). A date is also read as 2026-12-30, 30-Dec-2026 or December 30, 2026, and a date written day first (30/12/2026) is not turned round. An amount is read as 1,234.56, with a minus before or after it, in parentheses, or marked as a credit or a debit after it. An amount with a third decimal place, or with commas anywhere but between thousands, is left blank and never rounded or guessed. Commitment, obligation, delivered and paid figures are read the same way. Fix the column in the source and import the file again: the rows update in place.' },
            { problem: 'The sheet’s total row is listed under Rows to check.', fix: 'A row whose identifier says Total is the sheet’s own total, not a line to work, so it is not imported.' },
          ],
          permissions: 'Everyone, for their own work. Importing for a unit takes Post tasks and projects there.',
        },
      ],
    },
    {
      id: 'error-reports',
      title: 'Comparing error reports',
      paragraphs: [
        '**Work → Error reports** keeps each report a unit files, such as its unliquidated obligations (ULO), open commitments (OCMT), unmatched transactions (UMT), invoices on hold and sync errors reports, exactly as it stood on the day it was run. Each kind of report a unit files is a series, and the next report of a series is compared with the last: what is new, what is still open, what reopened and what was resolved, with the value open and the value resolved.',
        'Every figure opens the rows it counts, each with the row of the file it came from and every column it carried. Filing a report never creates or changes a document; where the unit also imported the report into the queue, a row leads to its document.',
      ],
      workflows: [
        {
          id: 'file-error-report',
          title: 'File an error report and read the comparison',
          purpose: 'See what changed since the last report of the same kind, and where the open value stands.',
          when: 'Each time the unit receives a report, such as the weekly ULO report.',
          needs: ['The report as a workbook or text file.', 'The day the report was run, and the column that identifies each error.'],
          steps: [
            { text: 'Open **Work → Error reports** and select **File a report**, or **File the next report** in a series already filed.' },
            { text: 'Choose the **Unit**, the **Report** it is, and the day it **Stands on**. Add a **Note** if a reader should know where it came from. Then choose the file and select **Next**.' },
            { text: 'Choose the **Sheet** and its **Heading row**, then select **Next**.' },
            { text: 'Under **Which column identifies each error**, choose the column. Set what each other column holds, and which statuses mean closed if a column holds a status. Then select **Preview**.' },
            { text: 'Check the preview, then select the **File** button, which counts the rows.' },
            { text: 'Select **Open the comparison**.' },
          ],
          result: 'The comparison shows what is new, still open, reopened and resolved since the report before, with the value of each. Each figure opens the rows behind it.',
          mistakes: ['Filing a report under the day you received it. The comparison follows the days the reports stand on; use the day the report was run.'],
          troubleshooting: [
            { problem: 'The page says error reports are not available for this unit.', fix: 'Reading them takes View shared records in the unit. Ask a leader for a role that carries it.' },
            { problem: 'File a report is not offered.', fix: 'Filing takes Post tasks and projects in the unit as well as View shared records.' },
            { problem: 'The comparison says no earlier report stands in this series.', fix: 'This is the first report of its kind for the unit. The comparison starts with the next one.' },
            { problem: 'A report was filed with the wrong file, day or unit.', fix: 'Open its series, find it under **Every report filed**, select **Withdraw**, write **Why**, and select **Withdraw it**. Then file the right one. A withdrawn report is kept, shown as withdrawn, and left out of every comparison.' },
            { problem: 'A row of the sheet is missing from the report.', fix: 'It may have been refused. Open the series and select the number under **Refused** beside the report to list those rows, each with its row number and why. Fix the sheet, withdraw the report and file it again.' },
            { problem: 'The preview says a report for that day is already filed.', fix: 'One report of a kind stands on each day. Withdraw the one filed before, then file again.' },
          ],
          permissions: 'In a Unit Instance that offers Error reports: reading a unit’s reports takes View shared records there, and filing or withdrawing one also takes Post tasks and projects. Figures by Marine take Open member records, and taking a file away takes Export unit data.',
        },
      ],
    },
    {
      id: 'examples',
      title: 'Keeping a solved document as an example',
      paragraphs: [
        'Once a unit’s document is resolved and its resolution verified, a leader of the unit who did not resolve it may validate it as an example. The next document like it then offers it as a source, ranked as a validated earlier document, with what told the cause apart and what fixed it.',
      ],
      workflows: [
        {
          id: 'validate-example',
          title: 'Validate a resolved document as an example',
          purpose: 'Let the next person who meets the same problem learn from how this one was solved.',
          when: 'A document was resolved and verified, and the way it was worked is worth repeating.',
          needs: ['What told the cause apart, and what fixed it, in up to 1,000 characters.'],
          steps: [
            { text: 'Open the resolved document and turn on **Extended view** in its heading. In its **Diagnosis**, find **A validated example for the next document like it**.' },
            { text: 'Select **Validate as an example**.' },
            { text: 'Choose the **Part of the diagnosis it speaks to**, and write **What it shows the next person**.' },
            { text: 'Select **Validate**.' },
          ],
          result: 'The message **Validated. Documents like it will offer it.** appears. Like documents list it among their sources.',
          mistakes: ['Validating a document only because it closed. An example teaches the next person; validate one whose cause and fix are worth repeating.'],
          troubleshooting: [
            { problem: 'Validate as an example is not offered.', fix: 'The panel says why: the document is not shared with its unit, is not resolved and verified, followed no procedure, has no decided cause, or you resolved it yourself.' },
            { problem: 'An example should no longer be offered.', fix: 'Under **This document as an example**, select **Withdraw**, give your reason, and select **Withdraw it**. The example is kept with your reason and no longer offered.' },
          ],
          permissions: 'Leaders of the document’s unit whose role carries Reassign work or Edit others’ records, other than the person who resolved it.',
        },
      ],
    },
  ],
};
