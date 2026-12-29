import { EVERY_READER, type ManualChapter } from '../model.ts';

export const EVALUATIONS: ManualChapter = {
  id: 'evaluations',
  number: 10,
  title: 'Using JEPES and FITREP assistance',
  readers: EVERY_READER,
  summary: 'How Vantage turns the work you logged into evaluation input: the narrative and the bullets, the export for your reporting senior, a written report that cites its records and keeps every revision, and how a leader reads a Marine’s input.',
  sections: [
    {
      id: 'evaluation-input',
      title: 'What Vantage prepares for an evaluation',
      paragraphs: [
        'Marines in grades E-1 to E-4 are evaluated under the Junior Enlisted Performance Evaluation System (JEPES); sergeants and above, and officers, receive a fitness report (FITREP). Vantage reads the rank on your profile and prepares input for the system that applies to you. Under **Evaluation system** you can choose the other.',
        'The input is built only from entries you logged. Each statement traces to its entries, every figure in it comes from your record, and nothing is sent to any other system: you copy the text or export it, and hand it to your reporting senior, who writes the evaluation.',
      ],
      table: {
        caption: 'The input for each system',
        columns: ['System', 'What Vantage drafts', 'Where'],
        rows: [
          ['JEPES', 'Billet accomplishments, written as a narrative, and a bullet package grouped by area.', 'Evaluations & Reports, Analysis: the Narrative and Bullets views.'],
          ['FITREP', 'The Marine reported on (MRO) worksheet input: a Section C draft, the professional military education (PME) and self-education block, and the Other block for awards, commendatory correspondence and community involvement.', 'Evaluations & Reports, Analysis: the Narrative and Bullets views.'],
          ['Either', 'A report you write yourself, section by section, against the records it cites, with every saved revision kept.', 'Evaluations & Reports, Write a JEPES or FITREP report.'],
        ],
      },
    },
    {
      id: 'narrative',
      title: 'Drafting the narrative',
      paragraphs: [
        'The **Narrative** view of **Evaluations & Reports → Analysis** writes your billet accomplishments, or your Section C draft, from the entries in the period. The writer runs inside Vantage and sends nothing anywhere. It tidies tense, first person and filler in the text it writes; your entries stay as you logged them.',
        'Beside the text, **Reviewer** grades how the narrative reads, out of 100, and says what would make it stronger. **Sources** lists every entry in the period and where it went, **Groups** joins work that served one result into one statement, and **Figures** shows that each figure in the text comes from your record.',
      ],
      screen: 'narrative',
      workflows: [
        {
          id: 'draft-narrative',
          title: 'Draft your narrative',
          purpose: 'Turn the work you logged into billet accomplishments or a Section C draft you can hand to your reporting senior.',
          when: 'Before your reporting senior writes your evaluation, at the end of a marking period, or when your senior asks for input.',
          needs: ['Entries logged for the period, each with a result and, where there is one, a number.'],
          steps: [
            { text: 'Open **Evaluations & Reports → Analysis** and choose **Narrative**. Choose the period the evaluation covers.' },
            { text: 'Choose the **Format**, **Bullets** or **Paragraph**, the **Length**, and the **Density**: **Best fit**, **Full** or **Compact**. Tick **Spell out acronyms** if your senior wants them spelled out.' },
            { text: 'Under **Sources**, select **Leave out** beside an entry that should not be in the text, **Put back** to return one, or **Always keep** to keep one that did not fit.' },
            { text: 'To join two statements about one result, select one in the text, open **Group with another statement**, and select **Group** beside the other. Where Vantage offers a group under **Groups**, select **Group them**.' },
            { text: 'Read **Reviewer** and its grade, and what it says would add to it. Select **Another wording** for a different draft from the same entries.' },
            { text: 'Select a sentence to see where it came from, why it made the cut, and the other ways it can be written.' },
            { text: 'To change the words yourself, select **Edit text** and write in the box. Select **Copy** to copy the text.' },
          ],
          result: 'The narrative is ready to copy or export. Every statement in it traces to an entry, and the grade says what would strengthen it.',
          mistakes: [
            'Leaving the browser tab before exporting an edited narrative. Edits are kept in that tab until it closes or you sign out; export or copy them first, or write a report that keeps its revisions.',
            'Adding a figure in your edit that no entry gives. Log the work that backs the figure, or correct the text.',
          ],
          troubleshooting: [
            { problem: 'The narrative says nothing was logged in this period.', fix: 'Widen the period, or log the work you did.' },
            { problem: 'Format, Length and Density do nothing.', fix: 'They wait while your edited text stands. Select **Back to the written version** to use them again, or **Start over** to clear every choice.' },
            { problem: 'Group with another statement is not shown.', fix: 'No other statement of the same area can be joined to that one, or you are looking at your edited text.' },
            { problem: 'The page warns that the record changed after the narrative was edited.', fix: 'An entry changed since you edited the text. Select **Check the narrative** and read it against the record.' },
          ],
          permissions: 'Everyone, for their own record.',
        },
        {
          id: 'export-input',
          title: 'Export your evaluation input for your reporting senior',
          purpose: 'Give your reporting senior your input as a file that prints the same everywhere.',
          when: 'Your narrative and bullets are ready, and your senior asks for your input.',
          needs: ['A narrative you have read, in the **Narrative** view.'],
          steps: [
            { text: 'In **Evaluations & Reports → Analysis**, check the period and the narrative.' },
            { text: 'Select **Export JEPES input PDF**, or **Export FITREP input PDF**, at the top of the page. It downloads a Portable Document Format (PDF) file.' },
            { text: 'If Vantage says a figure is not in your record, select **Cancel** and correct the text, or select **Print as written** if the figure is yours to state.' },
          ],
          result: 'The PDF holds your narrative as you left it and the rest of your input, under the handling line your deployment sets.',
          mistakes: ['Printing as written a figure that no entry backs. Your senior relies on every figure; log the work behind it instead.'],
          troubleshooting: [
            { problem: 'The file is for the wrong evaluation system.', fix: 'Choose the right one under **Evaluation system**, or correct your rank under **Settings → Profile**, then export again.' },
          ],
          permissions: 'Everyone, for their own record.',
        },
      ],
    },
    {
      id: 'bullets',
      title: 'The bullet package',
      paragraphs: [
        'The **Bullets** view writes bullets from the finished work in the period, grouped by evaluation area, the strongest first. **Bullet style** writes them in the JEPES or FITREP style, or as for a résumé, and **Bullets per area** sets how many each area holds. An entry with no result or number can still get one, ranked below stronger work, and repeated work of one kind may be written as a single total. Entries Vantage held back are listed under **Held back from the input**, each with the reason.',
      ],
      workflows: [
        {
          id: 'copy-bullets',
          title: 'Copy your bullet package',
          purpose: 'Take your strongest accomplishments, written as bullets, into a counseling, an award write-up or your evaluation input.',
          when: 'You need bullets for a write-up, or your senior asks for them.',
          needs: ['Entries logged in the period. Those with a result and a number make the strongest bullets.'],
          steps: [
            { text: 'Open **Evaluations & Reports → Analysis** and choose **Bullets**. Choose the period.' },
            { text: 'Choose a **Bullet style** and how many **Bullets per area**.' },
            { text: 'Select **Copy all**, or the copy button beside one bullet.' },
          ],
          result: 'The bullets are copied, ready to paste where you need them.',
          mistakes: ['Copying a bullet that says only what you did. An entry with no result or number is still printed, as a weak bullet; add what came of the work to the entry first.'],
          troubleshooting: [
            { problem: 'The view says there is nothing to package.', fix: 'The period holds no finished work. Widen the period, or log the work you did.' },
          ],
          permissions: 'Everyone, for their own record.',
        },
      ],
    },
    {
      id: 'written-report',
      title: 'Writing a report that cites its records',
      paragraphs: [
        '**Evaluations & Reports → Write a JEPES or FITREP report** keeps a report you write yourself. You choose the records it cites, from your own entries, training, awards and counseling inside its period, and write each section beside them. Each saved revision records the facts it was built from. As it saves, Vantage reads every cited record again and asks you to read any that changed first, so an export hands over exactly what was reviewed.',
      ],
      screen: 'report-studio',
      workflows: [
        {
          id: 'write-report',
          title: 'Write and save a report',
          purpose: 'Keep your evaluation input as a document you can come back to, revise and export, with every claim tied to its record.',
          when: 'You want more than the drafted narrative: your own words, sections your senior asked for, or a report you will revise over weeks.',
          needs: ['The period the report covers.', 'The records it should cite, already logged.'],
          steps: [
            { text: 'Open **Evaluations & Reports → Write a JEPES or FITREP report** and select **New report**.' },
            { text: 'Give it a **Title**, choose the **Period**, and select **Start**. The period stays as you set it; only records with at least one day inside it can be cited, and an award goes by its award date.' },
            { text: 'Select **Choose records**, tick the records the report cites, and select the **Use** button, which counts them.' },
            { text: 'Write each section under its heading: **Mission accomplishment**, **Leadership** and **Individual character** to start. Select **Add a section** for another, and rename any heading.' },
            { text: 'To check a claim, select a cited record in the list beside the text, then **Back to writing**.' },
            { text: 'Say under **What changed in this revision** what you did, and select **Save revision**.' },
          ],
          result: 'The report is saved as a revision, with the records it cites. It is listed on **Write a JEPES or FITREP report**, and **Records → Drafts** lists it as a draft waiting on you.',
          mistakes: ['Citing records the text does not use. Cite what each claim stands on, so a reader can check it.'],
          troubleshooting: [
            { problem: 'Save revision cannot be selected.', fix: 'A report cannot be saved without cited records. Select **Choose records** first.' },
            { problem: 'The record picker says nothing is in this period.', fix: 'Nothing you logged has a day inside the report’s period. Log the work first, or start a new report for a wider period.' },
            { problem: 'Vantage says the wording was written against facts that have since changed.', fix: 'Read the records marked as changed, select **I have read the updated facts**, correct the text if it needs it, and save again.' },
          ],
          permissions: 'Everyone, for their own record. A written report is private to its author.',
        },
        {
          id: 'export-revision',
          title: 'Export a saved revision',
          purpose: 'Hand over exactly the revision that was reviewed, with the records it cites.',
          when: 'Your senior or a reviewer asks for your report, or you keep a copy of a finished one.',
          needs: ['A report with at least one saved revision.'],
          steps: [
            { text: 'Open the report from **Write a JEPES or FITREP report**.' },
            { text: 'Select **Export revision** to export the latest, or select **History** and **Export** beside an earlier revision.' },
          ],
          result: 'A text file downloads holding that revision as it was saved, with the records it cites.',
          mistakes: ['Exporting before saving your latest changes. Unsaved text is not in any revision; save first.'],
          troubleshooting: [
            { problem: 'Export revision is not offered.', fix: 'The report has no saved revision yet. Save one first.' },
          ],
          permissions: 'The report’s author.',
        },
      ],
    },
    {
      id: 'leaders',
      title: 'Reading a Marine’s input as a leader',
      paragraphs: [
        'A reporting senior or a leader who prepares a Marine’s evaluation reads the same analysis from the Marine’s page. It is drawn only from what the Marine shared with the units where you may open their records, and a private entry is never included. Opening a Marine’s records is logged, and the Marine can see who opened them (chapter 4).',
      ],
      workflows: [
        {
          id: 'review-marine-input',
          title: 'Review a Marine’s evaluation input',
          purpose: 'See what a Marine’s shared record shows before you write or review their evaluation.',
          when: 'A marking period ends for a Marine you lead, or before a counseling.',
          needs: ['The Marine, in a unit where your role carries Open member records.'],
          steps: [
            { text: 'Open **Personnel → Roster** and select **Open** beside the Marine.' },
            { text: 'Select **Analysis** on the Marine’s page.' },
            { text: 'Choose the period and the **Narrative** or **Bullets** view. To keep a copy, use the export button at the top of the page.' },
          ],
          result: 'You read the Marine’s input as they would see it, drawn from what they shared with your units, under a line naming the units it was drawn from.',
          mistakes: ['Treating a thin record as thin work. The input holds only what the Marine logged and shared; ask them to log and share their work.'],
          troubleshooting: [
            { problem: 'Analysis is not on the Marine’s page.', fix: 'Opening a Marine’s records takes Open member records in a unit they belong to.' },
          ],
          permissions: 'Leaders whose role carries Open member records in a unit the Marine belongs to.',
        },
      ],
    },
  ],
};
