import { EVERY_READER, type ManualChapter } from '../model.ts';

export const SECURITY: ManualChapter = {
  id: 'security',
  number: 18,
  title: 'Following security and data-handling requirements',
  readers: EVERY_READER,
  summary: 'What may and may not go into Vantage, who can see what, how printed and downloaded records are marked and handled, how to protect your account and take your records with you, and how Unit Managers control support access, retention and legal holds.',
  sections: [
    {
      id: 'rules',
      title: 'What goes into Vantage',
      paragraphs: [
        'Vantage holds unclassified work records. Do not enter classified information. Keep sensitive personal details, such as Social Security numbers or medical specifics, out of free text: no workflow in Vantage needs them, and a summary, a note or a support request is never the place for them.',
        'Sign-in shows the Department of Defense (DoD) notice where your deployment requires it, and you accept it before you sign in. Every page Vantage prints or downloads carries the handling line your deployment sets, at the top and the foot of each page. Treat each printed or downloaded record as the line marks it, and keep it only where your command allows records of that kind.',
      ],
      points: [
        'Enter only what the work needs, in plain words.',
        'Never share your password, your recovery codes or a temporary password with anyone.',
        'Lock or sign out of an unattended device. Vantage signs you out after 15 idle minutes, or sooner where your deployment sets it.',
        'Store and send downloads only by the means your command approves for records marked as they are.',
      ],
    },
    {
      id: 'who-sees',
      title: 'Who can see what',
      paragraphs: [
        'Your entries are private until you share one with a unit. Leaders see what was shared with the units they lead, and every time a leader opens a member’s record it is logged; you can see who opened yours (chapter 4). A Unit Instance’s Unit Managers manage its people and units, not your records. Vantage Administrators see a Unit Instance as a name and its counts, and look at shared work only when its Lead Unit Managers approve it, read-only and for a set time.',
        'Your account is yours, not your command’s: it moves with you between Unit Instances, and your private entries, career plan and readiness stay with it. Everything done in a Unit Instance is written to its tamper-evident audit trail.',
      ],
      workflows: [
        {
          id: 'protect-account',
          title: 'Protect your account, and sign out a lost device',
          purpose: 'Keep anyone else out of your account, and end their access at once if a device is lost.',
          when: 'You first sign in, a device is lost or shared, or you see a sign-in you do not recognize.',
          needs: ['Your password, and your authenticator app or a passkey to add.'],
          steps: [
            { text: 'Turn on the authenticator app or add a passkey under **Settings → Security** (chapter 1), so a password alone never gets in. Skip this where the page names the only sign-in your deployment accepts.' },
            { text: 'Read **Signed-in devices** under **Settings → Security**. Select **Sign out** beside a device you do not recognize, or **Sign out others**.' },
            { text: 'If you cannot tell which device is which, select **Sign out** under **Sign out everywhere** in **Settings → Your data**, and change your password.' },
            { text: 'If your phone with the authenticator app is lost, ask Vantage support to reset your second factor, and set it up again.' },
          ],
          result: 'Only your own devices are signed in, and your account asks for more than a password.',
          mistakes: ['Waiting to see whether a lost device turns up. Sign it out now; signing in again takes a minute.'],
          troubleshooting: [
            { problem: 'A sign-in you do not recognize appears.', fix: 'Sign out everywhere, change your password, and tell your Unit Manager.' },
          ],
          permissions: 'Everyone, for their own account.',
        },
        {
          id: 'take-records',
          title: 'Take a copy of your records when you leave',
          purpose: 'Keep your own record, and leave your work in good hands, when you leave a unit or the Marine Corps.',
          when: 'Before your last day in a unit, or before your end of active service (EAS).',
          needs: ['Nothing beyond your account.'],
          steps: [
            { text: 'Close or hand off the work you hold (chapter 7). Anything still claimed is released to the team when you leave.' },
            { text: 'Open **Settings → Your data** and download **Everything (ZIP)**, which opens without Vantage, or **Everything (Excel)**.' },
            { text: 'Store the download as its handling line requires.' },
          ],
          result: 'You hold a copy of your record, and nothing you were working is left stranded.',
          mistakes: ['Leaving the download on a shared computer. Move it to storage your command approves, and delete the copy left behind.'],
          troubleshooting: [
            { problem: 'The whole download is more than you need.', fix: 'Choose the categories to export, and take each as a spreadsheet instead.' },
          ],
          permissions: 'Everyone, for their own records.',
        },
      ],
    },
    {
      id: 'support-access',
      title: 'Vantage support access',
      paragraphs: [
        'When Vantage support needs to look inside a Unit Instance to fix a problem, it asks. With **Ask a Lead Unit Manager first** on, the recommended setting (chapter 13), nothing opens until a Lead Unit Manager approves. Approval opens the Unit Instance’s units and the work shared with them to that person, read-only, for the time shown: never member detail, never private entries, never changes. Every request, decision and end is in the audit trail.',
      ],
      workflows: [
        {
          id: 'approve-support',
          title: 'Approve or refuse a support request to look inside',
          purpose: 'Decide whether Vantage support may look inside your Unit Instance, and for how long.',
          when: 'Vantage support asks for access, and **Waiting on you** in the Unit Manager console shows it.',
          needs: ['The request’s reason, such as the help ticket it serves.'],
          steps: [
            { text: 'In the Unit Manager console, select **Vantage access** under Oversight.' },
            { text: 'Read who asks, why and for how long.' },
            { text: 'Select **Approve** or **Deny**. Add a **Note** for support to read if you like, then select **Approve** or **Deny** again.' },
            { text: 'To end access early, select **End now**.' },
          ],
          result: 'Approved access opens read-only and ends on its own at the time shown. A denied request ends there, and support is told and may ask again.',
          mistakes: ['Approving a request with no reason you can check. Ask support which ticket it serves before you approve.'],
          troubleshooting: [
            { problem: 'Approve is not offered.', fix: 'Only a Lead Unit Manager approves Vantage access.' },
          ],
          permissions: 'Lead Unit Managers decide. Unit Managers, Records Officers and Unit Auditors see the requests and their history.',
        },
      ],
    },
    {
      id: 'retention',
      title: 'Retention and legal holds',
      paragraphs: [
        'How long the work shared with your units is kept is set by your Unit Instance’s retention schedules, each naming the authority it follows. A schedule keeps a kind of record for a set number of days from the record’s own date, then reports it, makes it anonymous by keeping the counts and dropping the words, or destroys it. Each schedule is off until it is turned on. A legal hold suspends disposition for what it covers, whatever the schedules say, and always wins. A hold on one person keeps their own records and what they wrote on anyone else’s: a counseling they gave or amended, an award they recorded, and a duty they recorded or reviewed. It also keeps from being destroyed any record they commented on or added a file to.',
      ],
      workflows: [
        {
          id: 'run-retention',
          title: 'Set a retention schedule and run disposition',
          purpose: 'Keep records as long as the authority requires, and no longer.',
          when: 'Your command adopts a records schedule, or disposition is due.',
          needs: ['The kind of record, how long to keep it, what to do after, and the authority, such as the records schedule and its item.'],
          steps: [
            { text: 'In the Unit Manager console, select **Retention** under Data.' },
            { text: 'Select **Set** beside the kind of record, or **Edit** where it already has a schedule. Set **Keep for**, **Then** and the **Authority**, turn on **Enabled**, and select **Save schedule**.' },
            { text: 'Select **See what is eligible** and read what disposition would do now: what is eligible, what is held, and what it would act on.' },
            { text: 'Select **Run disposition**.' },
          ],
          result: 'Eligible records not under a hold are reported, made anonymous or destroyed as the schedule says, and the run is kept in the disposition history, even when it removed nothing.',
          mistakes: ['Turning on a schedule without its authority. A schedule with no citation is somebody’s guess; enter the authority it follows.'],
          troubleshooting: [
            { problem: 'The page says no schedule is enabled, so there is nothing to run.', fix: 'Turn on at least one schedule first.' },
            { problem: 'Nothing is disposed of.', fix: 'A legal hold over the whole Unit Instance is open, or holds cover the records. Nothing a hold covers is disposed of.' },
          ],
          permissions: 'Lead Unit Managers and Records Officers.',
        },
        {
          id: 'legal-hold',
          title: 'Place or release a legal hold',
          purpose: 'Stop records being destroyed while an investigation, inquiry or litigation needs them.',
          when: 'Legal counsel, an inspector general or the command directs that records be preserved.',
          needs: ['What the hold covers, and the authority or matter it serves.'],
          steps: [
            { text: 'In the Unit Manager console, select **Retention** under Data, then **Place a hold**.' },
            { text: 'Choose what it **Covers**: everything the Unit Instance holds, one kind of record, or one person, whom you find by name among the Unit Instance’s members and those who have left it. What somebody shared stays with the Unit Instance after they leave, and a hold keeps it. Give the reason and authority.' },
            { text: 'Select **Place the hold**.' },
            { text: 'When the matter closes and you are told to, select **Release** beside the hold, read what it covers, and select **Release** again.' },
          ],
          result: 'The message **Hold placed.** appears, and the hold is listed with what it covers, by name where that is one person. Nothing the hold covers is disposed of until it is released.',
          mistakes: ['Releasing a hold on your own judgment. Release it only when whoever directed it says so.'],
          troubleshooting: [
            { problem: 'Place a hold is not offered.', fix: 'Placing holds takes the legal holds permission, which Lead Unit Managers and Records Officers hold.' },
          ],
          permissions: 'Lead Unit Managers and Records Officers.',
        },
      ],
    },
  ],
};
