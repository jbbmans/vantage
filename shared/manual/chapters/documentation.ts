import { EVERY_READER, type ManualChapter } from '../model.ts';

const COUNSEL = 'Leaders whose role in the Marine’s unit carries Counsel members. A Marine records their own in their own record.';

export const DOCUMENTATION: ManualChapter = {
  id: 'documentation',
  number: 11,
  title: 'Managing documentation and supporting records',
  readers: EVERY_READER,
  summary: 'How Vantage keeps the records that back a Marine’s work and career, training, awards, counseling and duty, and the sealed history and correspondence that back a document.',
  sections: [
    {
      id: 'kinds',
      title: 'The records Vantage keeps',
      paragraphs: [
        'Besides the activities you log (chapter 6), Vantage keeps the records that document a Marine’s career and the duty they stand. Each is kept private or shared with your unit as you choose, and each can carry files as evidence, such as a certificate or a signed citation (chapter 6). A deleted record comes back with **Undo** on the message that confirms the delete, and is removed for good after 30 days.',
        'A document keeps its own documentation: every value, who recorded it and where it came from, in a history nobody can edit. A correction is added beside the value it corrects, and the original stays.',
      ],
      table: {
        caption: 'Where each kind of record is kept',
        columns: ['Group', 'Page', 'What it holds'],
        rows: [
          ['Training & Development', 'Training', 'Professional military education (PME), courses, certifications and college, with the hours each earned.'],
          ['Records', 'Awards', 'Awards in progress and presented, with the citation and who signed off.'],
          ['Records', 'Counseling', 'Counselings you received and gave, each with its acknowledgement and any amendment.'],
          ['Records', 'Duty', 'Duty you stood, with the points your unit’s scoring gives once a reviewer approves it.'],
          ['Records', 'Timeline', 'Everything in your record, in the order it happened.'],
          ['Records', 'Contributions', 'Each step you recorded on a document, credited to you.'],
        ],
      },
    },
    {
      id: 'training',
      title: 'Training records',
      paragraphs: [
        'Training hours count toward your training-hour goals and appear in your analysis and the evaluation input you write. Enter a course code to look the course up in the approved catalogs: what the catalog says is marked as verified, and anything you enter yourself is kept as entered.',
      ],
      workflows: [
        {
          id: 'record-training',
          title: 'Record a course or certification',
          purpose: 'Keep a record of training you completed, are taking or have scheduled, with the hours it earned.',
          when: 'You finish a course, earn a certification, enroll in a class or complete PME.',
          needs: ['The course code if it has one, or its title, provider and hours.', 'The certificate or transcript, if you will attach it.'],
          steps: [
            { text: 'Open **Training & Development → Training** and select **New training**.' },
            { text: 'Enter the **Course code** and, if the catalog lists it, select **Use these details**. Otherwise fill in the **Title**, **Provider** and **Hours** yourself.' },
            { text: 'Choose its **Type** and **Status**: completed, in progress or scheduled.' },
            { text: 'Select **Add training**, or **Save draft** to keep it to yourself and finish it later.' },
            { text: 'To attach the certificate, open the training by its title and select **Add evidence** (chapter 6).' },
          ],
          result: 'The training is in your record, its hours count toward your goals, and any file you attached is kept with it.',
          mistakes: ['Marking scheduled training as completed. Only completed training counts toward your hours; change the status when you finish.'],
          troubleshooting: [
            { problem: 'The course code finds nothing.', fix: 'No approved catalog lists it. Fill in the details yourself; they are kept as entered.' },
          ],
          permissions: 'Everyone, for their own record, in a Unit Instance that offers Training.',
        },
      ],
    },
    {
      id: 'awards',
      title: 'Awards',
      paragraphs: [
        'An award is tracked from the day someone plans to recommend it until it is presented, or declined. Its status moves through planned, recommended, submitted, approved and presented, with the date of each step, the recommending official and the approving authority. A leader may recommend an award for a Marine they counsel; it is then in the Marine’s record, shared with the unit.',
      ],
      workflows: [
        {
          id: 'track-award',
          title: 'Record an award and track it to presentation',
          purpose: 'Keep each award in the record with its citation and where it stands, so nothing stalls unseen.',
          when: 'You start an award recommendation, it moves along its routing, or it is presented.',
          needs: ['The award’s name and type.', 'The citation text, and the dates and names of the people who recommended and approved it, as you learn them.'],
          steps: [
            { text: 'Open **Records → Awards** and select **New award**. A leader recording one for a Marine opens the Marine’s page and selects **Recommend award**.' },
            { text: 'Fill in the **Award**, its **Type** and **Status**, and the **Period end / award date**.' },
            { text: 'Fill in the **Recommending official**, the **Approving authority**, and the **Submitted**, **Approved** and **Presented** dates you know. Write or paste the **Citation**.' },
            { text: 'Use **Notes** for tracking numbers, routing and who has it now.' },
            { text: 'Select **Add award**. As it moves along, select **Edit** on its card, change the **Status** and dates, and select **Save changes**.' },
          ],
          result: 'The award is in the record with its status, citation and dates, and **Records → Awards** counts it as in progress or presented.',
          mistakes: ['Leaving an award at Submitted after it was approved. Update the status as it moves, so the record and your leaders see where it stands.'],
          troubleshooting: [
            { problem: 'Recommend award is not on the Marine’s page.', fix: 'Recommending an award for a Marine takes Counsel members in their unit.' },
          ],
          permissions: COUNSEL,
        },
      ],
    },
    {
      id: 'counseling',
      title: 'Counseling',
      paragraphs: [
        'A counseling a leader records goes through three stages. A draft is seen only by the counselor. Shared for review, the Marine can read it and comment. Once finalized, it changes only by amendment, and the Marine is asked to acknowledge it. Acknowledging confirms the Marine read it, not that they agree. Every amendment says why, and the earlier text is kept in its amendment history.',
        'A counseling downloads as the counseling worksheet, a fillable Portable Document Format (PDF) form laid out box for box as the form Marines use. A Marine may also keep their own notes of a counseling they received; those are always final, and theirs to edit.',
      ],
      screen: 'counseling',
      workflows: [
        {
          id: 'record-counseling',
          title: 'Record and finalize a counseling',
          purpose: 'Put a counseling on the Marine’s record in words both of you have read.',
          when: 'You counsel a Marine you lead: a periodic counseling, a performance counseling, or one for an event.',
          needs: ['The date of the session, which finalizing needs.', 'A summary of what was discussed and decided, and the strengths, areas to improve and goals set.'],
          steps: [
            { text: 'Open the Marine’s page from **Personnel → Roster** and select **New counseling**.' },
            { text: 'Fill in the **Date** and **Type**, the **Summary**, which is required, and the **Strengths**, **Areas to improve**, **Goals set** and **Follow-up** date.' },
            { text: 'Select **Save draft** to keep it to yourself, **Share with Marine** to let them read it and comment before it is final, or **Finalize** if it is final now.' },
            { text: 'To finalize a draft or a shared counseling later, open it from **Records → Counseling**, select **Finalize**, and select **Finalize** again to confirm.' },
          ],
          result: 'The message **Finalized. The Marine is asked to acknowledge it.** appears. The counseling shows as awaiting the Marine’s acknowledgement.',
          mistakes: ['Finalizing before the Marine has read a draft you meant to discuss. Share it for review first; a final counseling changes only by amendment.'],
          troubleshooting: [
            { problem: 'Finalize asks for a date.', fix: 'Give the date of the counseling session: edit the draft, add the **Date**, then finalize.' },
            { problem: 'New counseling is not on the Marine’s page.', fix: 'Recording a counseling for a Marine takes Counsel members in their unit.' },
          ],
          permissions: COUNSEL,
        },
        {
          id: 'acknowledge-counseling',
          title: 'Acknowledge a counseling',
          purpose: 'Confirm that you read a counseling your leader recorded.',
          when: 'A counseling recorded about you is final and asks for your acknowledgement.',
          needs: ['Nothing beyond the counseling.'],
          steps: [
            { text: 'Open **Records → Counseling** and open the counseling marked as awaiting your acknowledgement.' },
            { text: 'Read it. To keep a copy, download it as the worksheet.' },
            { text: 'Select **Acknowledge**.' },
          ],
          result: 'The message **Acknowledged.** appears, and the counseling shows that you acknowledged it.',
          mistakes: ['Holding back an acknowledgement because you disagree. Acknowledging says you read it; raise your disagreement with your leader, or keep your own notes of the counseling.'],
          troubleshooting: [
            { problem: 'The counseling asks for your acknowledgement again.', fix: 'It was amended. Read the new revision and why it changed, then acknowledge it.' },
          ],
          permissions: 'The Marine the counseling is about.',
        },
        {
          id: 'amend-counseling',
          title: 'Amend a final counseling',
          purpose: 'Correct a final counseling while keeping what it said before.',
          when: 'A final counseling holds a mistake, such as a wrong follow-up date.',
          needs: ['What needs changing, and why.'],
          steps: [
            { text: 'Open the counseling from **Records → Counseling** and select **Amend…**.' },
            { text: 'Change what needs amending.' },
            { text: 'Write **Why it is amended**. The Marine reads this.' },
            { text: 'Select **Amend**.' },
          ],
          result: 'The amendment becomes the counseling’s new revision, the earlier text is kept under **Amendment history**, and the Marine is asked to acknowledge it again.',
          mistakes: ['Amending to change what was said in the session. An amendment corrects the record of the session; a new conversation is a new counseling.'],
          troubleshooting: [
            { problem: 'Vantage says nothing in the counseling changed.', fix: 'Change what needs amending before you save, then say why.' },
            { problem: 'Vantage says the counseling changed since you opened it.', fix: 'Close it, open it again, and amend the newest text.' },
          ],
          permissions: 'The leader who recorded the counseling, while their role carries Counsel members in the Marine’s unit, or a leader whose role there carries Edit others’ records, for a counseling shared with the unit. Never the Marine it is about.',
        },
      ],
    },
    {
      id: 'duty',
      title: 'Duty',
      paragraphs: [
        'Duty is recorded once it has been stood, and it waits for a reviewer before it counts. The Unit Instance sets the kinds of duty it stands and how each is scored, and Vantage shows the points the scoring gives. A reviewer approves the duty, returns it for correction or rejects it; your own duty is another reviewer’s to decide.',
      ],
      workflows: [
        {
          id: 'record-duty',
          title: 'Record duty you stood',
          purpose: 'Put duty you stood on your record, where it counts once a reviewer approves it.',
          when: 'After each duty you stand.',
          needs: ['The duty type, the unit you stood it for, when it started and how long it lasted, and where.'],
          steps: [
            { text: 'Open **Records → Duty** and select **Record duty**.' },
            { text: 'Choose the **Duty type** and the unit you stood it for, and give when and how long. Add the **Location** and any **Notes** the reviewer should know, such as the turnover.' },
            { text: 'Select **Record duty**.' },
          ],
          result: 'The message **Duty recorded and submitted for review.** appears. The duty shows its calculated points and waits for a reviewer.',
          mistakes: ['Recording duty before you stood it. Record it after; a reviewer approves only duty stood.'],
          troubleshooting: [
            { problem: 'A reviewer returned your duty.', fix: 'Read what needs correcting, select **Correct it**, fix it, and select **Save and send back**.' },
            { problem: 'The form says the Unit Instance has no duty types yet.', fix: 'A Unit Manager sets the duty types (chapter 13). Ask yours to add them.' },
          ],
          permissions: 'Everyone, in a Unit Instance that offers Duty. A leader with Counsel members records duty for a Marine from the Marine’s page.',
        },
        {
          id: 'review-duty',
          title: 'Review duty your Marines stood',
          purpose: 'Decide whether duty counts, and at what points, so the record is right.',
          when: 'Duty is waiting for your review.',
          needs: ['What the Marine recorded, and what you know of the duty.'],
          steps: [
            { text: 'Open **Records → Duty** and select **To review**. It lists the duty waiting for you, the longest-waiting first.' },
            { text: 'Select **Approve** to approve it at the points the scoring gives. To approve it another way, select the duty’s name to open it, then **Approve with a note…** or **Different points…**.' },
            { text: 'To send it back, select **Return…** and write what needs correcting. To refuse it, select **Reject…** and write why it does not count.' },
          ],
          result: 'Approved duty counts at its points. Returned duty goes back to its Marine to correct, and rejected duty counts for nothing; the Marine reads your reason.',
          mistakes: ['Rejecting duty that only needs a correction. Return it, so the Marine can fix it and send it back.'],
          troubleshooting: [
            { problem: 'A decision was wrong.', fix: 'Open the duty and select **Reopen…** with the reason. It waits for review again.' },
            { problem: 'Different points… is not offered.', fix: 'It is on the opened duty, not on its row. Approving at points other than the scoring gives takes Override duty points.' },
            { problem: 'Your own duty is not in the list.', fix: 'Your own duty is another reviewer’s to decide, unless your role carries Approve own duty.' },
          ],
          permissions: 'Leaders whose role in the unit carries Review duty.',
        },
      ],
    },
    {
      id: 'case-records',
      title: 'The record of a document',
      paragraphs: [
        'A document’s **History** holds every change, who made it, and where each value came from: the imported sheet, a person reading the system, or Vantage itself. Every entry is sealed into the document’s chain, and the document shows **History sealed** with the count of entries; a changed, removed or inserted entry would show as a broken seal. Correspondence about a document, such as the emails asking another office for documents, is linked to it from the document.',
      ],
      workflows: [
        {
          id: 'correct-case-value',
          title: 'Correct a value recorded on a document',
          purpose: 'Fix a value read or entered wrongly without losing what was there.',
          when: 'A figure on a document was read from the wrong line or entered wrongly.',
          needs: ['The correct value, and the reason for the correction.'],
          steps: [
            { text: 'Open the document and find the value under **History**. If the page has no **History**, turn on **Extended view** in the document’s heading.' },
            { text: 'Select **Correct** beside it.' },
            { text: 'Enter the **Correct value**, check **Where you read it** and say why, then select **Record the correction**.' },
          ],
          result: 'The message **Corrected. The original is kept.** appears. The original stays in the history, marked as corrected, and calculations that used it show as stale until they are worked again.',
          mistakes: ['Recording the right figure as a new entry instead of correcting the wrong one. Use **Correct**, so the history shows which value replaced which and why.'],
          troubleshooting: [
            { problem: 'The document shows History seal broken.', fix: 'An entry was changed outside Vantage. Tell your Unit Manager and Vantage support at once, and do not rely on the document until they have looked.' },
            { problem: 'Correct is not offered.', fix: 'Corrections are recorded by whoever holds the document, while it is open.' },
          ],
          permissions: 'Whoever holds the document, while it is open.',
        },
        {
          id: 'link-thread',
          title: 'Link a correspondence thread to a document',
          purpose: 'Keep the emails about a document with the document, so the next person sees the whole story.',
          when: 'You ask another office for documents or an answer about a document, by email.',
          needs: ['The thread, started under **Work → Correspondence** (chapter 5).'],
          steps: [
            { text: 'Open the document and turn on **Extended view** in its heading. Under **Correspondence**, select **Link a thread**.' },
            { text: 'Search for the thread by its subject and select it.' },
          ],
          result: 'The message **Linked.** appears, and the thread is listed on the document. Select its subject to open it; on the thread, the document’s number opens the document.',
          mistakes: ['Keeping the emails only in your own mailbox. Link the thread, so whoever holds the document next can read it.'],
          troubleshooting: [
            { problem: 'No thread is offered.', fix: 'Start the thread under **Work → Correspondence** first, then link it.' },
            { problem: 'Vantage says the correspondence is not yours to link.', fix: 'Only people who may change the thread link it. Ask whoever started it.' },
          ],
          permissions: 'People who may change the thread and read the document, both in the same Unit Instance, where it offers Correspondence.',
        },
      ],
    },
  ],
};
