import { EVERY_READER, type ManualChapter } from '../model.ts';

export const REPORTING: ManualChapter = {
  id: 'reporting',
  number: 9,
  title: 'Reporting tools',
  readers: EVERY_READER,
  summary: 'What each reporting page is for, how to read your analysis, how to run, print, save and take away any report in the Report library, and what the unit dashboard counts.',
  sections: [
    {
      id: 'reporting-pages',
      title: 'The reporting pages',
      paragraphs: [
        'Every report Vantage draws is built from the records it reads, at the moment it runs, and every figure in it traces to an entry or a document. A report about yourself reads every record you keep, private ones included. A report about anyone else follows your roles: it counts what was shared with units whose records you may read, and never a private entry.',
        'Every printed or downloaded report carries the handling line your deployment sets, at the top and foot of each page. Each print and each download is written to the audit trail, and so is each time you read a report about someone else or about a unit.',
      ],
      table: {
        caption: 'The pages of Evaluations & Reports',
        columns: ['Group', 'Page', 'What it is for'],
        rows: [
          ['Evaluations & Reports', 'Write a JEPES or FITREP report', 'Evaluation input for the Junior Enlisted Performance Evaluation System (JEPES) or a fitness report (FITREP), written from your records (chapter 10).'],
          ['Evaluations & Reports', 'Analysis', 'What your record shows over a period: a narrative, bullets, the change from the period before, the full analysis, and a month at a time.'],
          ['Evaluations & Reports', 'Report library', 'Every report Vantage prints, about you, a Marine you lead, or a unit, with its choices saved to run again.'],
          ['Evaluations & Reports', 'Unit dashboard', 'For leaders: the unit’s output, documents, duty, training and roster, in figures.'],
        ],
      },
    },
    {
      id: 'analysis',
      title: 'Analysis',
      paragraphs: [
        '**Evaluations & Reports → Analysis** reads your record for the period you choose. Its heading names your evaluation input, JEPES input or FITREP input. The **Evaluation system** follows your rank unless you choose the other. Its views read the same entries in different ways: **Narrative**, **Bullets**, **Period over period**, **Full analysis** and **By month**.',
        'At the top of the page, **Export analysis PDF** downloads the analysis as a Portable Document Format (PDF) file laid out for paper, **Export JEPES input PDF** or **Export FITREP input PDF** downloads the evaluation input itself, **Export activities** downloads the period’s entries as a spreadsheet, and **Print or file** opens the same record as a report in the Report library.',
      ],
      screen: 'analysis',
      workflows: [
        {
          id: 'read-analysis',
          title: 'Read your analysis and keep a copy',
          purpose: 'See what your record shows for a period, and keep a printed copy for a counseling or a review.',
          when: 'Before a counseling, at the end of a marking period, or when you want to see where your work is going.',
          needs: ['The period you want, such as **Fiscal quarter**.'],
          steps: [
            { text: 'Open **Evaluations & Reports → Analysis**.' },
            { text: 'Choose the period, and the view that answers your question, such as **Period over period** to compare with the period before.' },
            { text: 'Choose a **Bullet style** and how many bullets per area if you will use the bullets in a write-up.' },
            { text: 'Select **Export analysis PDF** to download the analysis, or **Print or file** to print it or take another kind of file.' },
          ],
          result: 'The page shows the analysis for the period, and the PDF holds the same figures, laid out for paper, under the handling line.',
          mistakes: ['Reading a quiet period as poor work. A period with few entries may mean little was logged, not little was done; log as you go.'],
          troubleshooting: [
            { problem: 'The full analysis says Nothing measurable in this period.', fix: 'Widen the period, or add a quantity or a value to the work you logged.' },
            { problem: 'The heading names the wrong evaluation system.', fix: 'Choose it under **Evaluation system**, or correct your rank under **Settings → Profile**; by default the system follows your rank.' },
          ],
          permissions: 'Everyone, for their own record. A leader whose role carries Open member records opens a Marine’s analysis with **Analysis** on the Marine’s page; it counts only what the Marine shared with the leader’s units.',
        },
      ],
    },
    {
      id: 'report-library',
      title: 'The Report library',
      paragraphs: [
        '**Evaluations & Reports → Report library** holds every report Vantage prints. Each is about you, a Marine you lead, or a unit, for a period, with the filters it offers. It shows on the page as it prints: its title, whom it is about, the period, the filters, then its figures and tables.',
      ],
      screen: 'report-library',
      table: {
        caption: 'The reports',
        columns: ['Report', 'What it answers'],
        rows: [
          ['Individual performance', 'What a Marine’s record shows for the period, against the period before.'],
          ['Statistics', 'A Marine’s entries, outcomes, duty, training, counseling and activity, month by month.'],
          ['Unit performance', 'What the unit’s shared work produced in the period, week by week and team by team.'],
          ['Personnel', 'Who is in the unit: assignment, billet, supervisor, responsibilities and roles.'],
          ['Duty', 'The duty stood in the period, its hours and points, and how duty is scored.'],
          ['Training', 'Training completed, and where each Marine stands against the unit’s training requirements, including professional military education (PME).'],
          ['Financial KPI', 'The financial key performance indicators (KPIs): how the unit’s documents stand by procedure, open, value, age, resolved and the rate of resolution.'],
          ['Error report', 'Each financial document by error type: reference, amount, age, stage, who holds it and when it is due.'],
          ['Error report comparison', 'Two filed error reports of one kind compared: new, still open, reopened and resolved.'],
          ['Workload', 'Who holds what work, how old it is, and what each Marine did on it in the period.'],
          ['Activity', 'Every activity logged in the period, with what it produced.'],
          ['Leadership', 'What needs a leader: counseling due, awards in progress, overdue tasks, readiness not reported.'],
          ['Custom', 'The records you choose, with the columns, grouping and order you choose.'],
        ],
      },
      workflows: [
        {
          id: 'run-report',
          title: 'Run a report, then print it or take a file',
          purpose: 'Produce a report for a counseling, a brief or a file, as paper or as data.',
          when: 'A leader asks for figures, you prepare a brief, or you keep a record of a period.',
          needs: ['Which report, whom it is about, and the period.'],
          steps: [
            { text: 'Open **Evaluations & Reports → Report library** and choose the report.' },
            { text: 'If the report offers **About**, choose **You**, **A Marine** or **A unit**, then the Marine or unit. Choose the **Period** and any filters, and select **Run report**.' },
            { text: 'Select **Print** to print it, or **Download** and the kind of file: **PDF**, laid out for paper; **Spreadsheet (CSV)**, the main table as comma-separated values (CSV); **Excel workbook**, every table on a sheet of its own; or **Vantage file (JSON)**, the whole report as data in JavaScript Object Notation (JSON).' },
          ],
          result: 'The report is printed, or the file is downloaded, under the handling line, and the print or download is written to the audit trail.',
          mistakes: ['Passing a report about Marines to someone who may not read their records. A report carries what you may read; give it only to those who may read it too.'],
          troubleshooting: [
            { problem: 'A report about a Marine offers only a PDF.', fix: 'A spreadsheet or data file of someone else’s records needs Export unit data in every unit the report reads. The PDF is yours to download.' },
            { problem: 'A unit report offers no file.', fix: 'Taking a unit’s report away needs Export unit data in every unit it reads. It still prints from the page.' },
            { problem: 'The report says it is not yours to run.', fix: 'You do not lead that Marine, or you may not read that unit’s shared records.' },
          ],
          permissions: 'Everyone, for reports about themselves. A report about a Marine takes Open member records in a unit the Marine belongs to; a report about a unit takes View shared records there. Files follow the two rules above.',
        },
        {
          id: 'save-report',
          title: 'Save a report’s choices to run again',
          purpose: 'Run the same report each week or month in one step.',
          when: 'You produce the same report regularly, such as a monthly unit brief.',
          needs: ['A report with a period chosen, such as **This month**. A saved report keeps the period, not the dates.'],
          steps: [
            { text: 'Choose the report and its choices, with a period.' },
            { text: 'Select **Save these choices**, and give it a **Name**.' },
            { text: 'To let a unit’s members run it too, choose the unit under **Share with a unit**.' },
            { text: 'Select **Save**. Run it later from **Saved reports**.' },
          ],
          result: 'The report is listed under **Saved reports**. Each run reads the records fresh. A shared report names no Marine, and each member runs it with their own authority.',
          mistakes: ['Saving a report with fixed dates and expecting it to move. Choose a period, such as **This month**, so it moves with the calendar.'],
          troubleshooting: [
            { problem: 'The page says to choose a period before saving.', fix: 'The choices hold dates from a link. Choose a period in their place, then save.' },
          ],
          permissions: 'Everyone who may run the report.',
        },
      ],
    },
    {
      id: 'unit-dashboard',
      title: 'The unit dashboard',
      paragraphs: [
        '**Evaluations & Reports → Unit dashboard** shows the unit in view in figures, under five tabs: **Output**, **Documents**, **Duty**, **Training** and **Personnel**. Output counts only entries people shared with the unit, and Documents, Duty and Training only what was shared with it, for the window of dates you choose; Personnel is the roster as it stands today. A quiet figure may mean a quiet period or that nobody shared anything, and those are different problems.',
      ],
      screen: 'unit-dashboard',
      workflows: [
        {
          id: 'read-dashboard',
          title: 'Read the unit dashboard',
          purpose: 'See how the unit is doing, and open the records behind any figure.',
          when: 'Before a staff meeting, a counseling round or a report to the command.',
          needs: ['The unit in view at the top of the menu.'],
          steps: [
            { text: 'Open **Evaluations & Reports → Unit dashboard**.' },
            { text: 'Choose a tab, such as **Documents**, and the **Window** of dates.' },
            { text: 'Select a chart or total that opens records, such as a bar, to see the records it counts.' },
            { text: 'To print what is on screen, select **Print or file** at the top of the page; it opens the matching report in the Report library. To take the unit’s shared work away as data, select **Export unit data**.' },
          ],
          result: 'You see the unit’s figures, and the records behind each one you open, as far as your roles let you read them. Counts such as **Members** are figures only.',
          mistakes: ['Comparing a team’s figures with the command’s while the whole command is in view. Check the name at the top of the menu.'],
          troubleshooting: [
            { problem: 'Unit dashboard is not in the menu.', fix: 'It needs View shared records in the unit in view.' },
            { problem: 'The Members table opens no Marine.', fix: 'Opening a Marine’s shared record from it needs Open member records.' },
            { problem: 'The average scores and Readiness reported are not shown.', fix: 'They count only Marines whose records you may open, which needs Open member records.' },
            { problem: 'Export unit data is not offered.', fix: 'It needs Export unit data in the unit.' },
          ],
          permissions: 'People whose role in the unit carries View shared records. Opening a Marine takes Open member records, and exporting takes Export unit data.',
        },
      ],
    },
  ],
};
