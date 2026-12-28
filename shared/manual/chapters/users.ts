import { type ManualChapter } from '../model.ts';

const MEMBERS = 'Leaders whose role in the unit carries Manage members. In the Unit Manager console, Lead Unit Managers and Unit Managers, whose roles carry Members.';

export const USERS: ManualChapter = {
  id: 'users',
  number: 14,
  title: 'Managing users',
  readers: ['snco', 'unitOwner', 'administrator', 'leader'],
  summary: 'How people come into Vantage and a unit, how leaders and Unit Managers keep the roster right, and how sign-in trouble is fixed: invitations, join codes, enrolling and moving Marines, importing accounts, the personnel feed, Unit Instance roles, and help from Vantage staff.',
  sections: [
    {
      id: 'accounts',
      title: 'Accounts and how people join',
      paragraphs: [
        'Each person has one Vantage account and keeps it when they move between units or commands; their own records go with them. A unit adds people to itself in one of several ways, and none of them lets anyone read records they could not read before: what a person may read comes from the roles they are given.',
      ],
      table: {
        caption: 'Ways people come into a unit',
        columns: ['Way', 'Who uses it', 'When'],
        rows: [
          ['Invitation', 'Leaders with Manage members; Unit Managers', 'One named person, by an emailed or copied link that works once, for seven days.'],
          ['Join code', 'Leaders with Manage members; Unit Managers', 'A whole formation at once, where you can see who is in the room. Each person enters the code under Settings.'],
          ['Enroll an existing account', 'Leaders with Manage members', 'A Marine you already lead in another unit you manage.'],
          ['Account import', 'Unit Managers', 'A roster spreadsheet, one account and unit per Marine, each with a temporary password.'],
          ['Personnel feed', 'Unit Managers with the Personnel feed permission', 'Keeps names, ranks and end of active service (EAS) dates current from the roster extract, and separates people who left.'],
        ],
      },
    },
    {
      id: 'invitations',
      title: 'Invitations and join codes',
      paragraphs: [
        '**Administration → Invitations** holds both. An invitation is for one person: it carries their name, rank, billet and the role they arrive with, and works once, for seven days. A join code is for a group: anyone signed in who enters it under **Settings → Profile** joins the unit with the role it names, until it runs out of uses, expires or is revoked. Vantage keeps only a fingerprint of a join code, so it shows the code once.',
      ],
      screen: 'invitations',
      workflows: [
        {
          id: 'invite-person',
          title: 'Invite someone to a unit',
          purpose: 'Bring one named person into a unit with the right role from their first sign-in.',
          when: 'A Marine checks in, or someone outside the unit needs to join it.',
          needs: ['Their name, rank and email address, their billet, and the role they arrive with.'],
          steps: [
            { text: 'Open **Administration → Invitations**.' },
            { text: 'Fill in the **First name**, **Last name**, **Rank** and **Email**, and choose the **Billet** and the **Role on arrival**.' },
            { text: 'Where your deployment sends email and you entered an address, select **Send invitation** to email it. Otherwise the button reads **Create link**: select it, then **Copy link**, and send the link yourself.' },
          ],
          result: 'The invitation is listed under **Open invitations** until it is used or expires. The person accepts it and chooses their password (chapter 1).',
          mistakes: ['Sending one invitation link to a group. An invitation works once, for one person; use a join code for a group.'],
          troubleshooting: [
            { problem: 'The person says the link has expired.', fix: 'An invitation works for seven days. Revoke the old one and send a new one.' },
            { problem: 'Invitations is not in the menu.', fix: 'It needs Manage members in the unit.' },
          ],
          permissions: MEMBERS,
        },
        {
          id: 'create-join-code',
          title: 'Enroll a formation with a join code',
          purpose: 'Bring a group into a unit at once, each with their own account.',
          when: 'A formation, a class or a working party joins the unit together, and you can see who is in the room.',
          needs: ['The role they arrive with, how many may use the code, and how long it works.'],
          steps: [
            { text: 'Open **Administration → Invitations**, or **Invitations** in the Unit Manager console with the **Unit** chosen, and find **Join code for** and the unit’s name.' },
            { text: 'Choose the **Role on arrival**, set the **Uses** (blank for no limit) and how long it **Works for**, and add a **Note** saying who it is for.' },
            { text: 'Select **Create join code**, which makes the code at once, then **Copy code**. Vantage does not show it again.' },
            { text: 'Give the code to the group. Each person signs in and enters it under **Settings → Profile**, in **Join with a code**.' },
            { text: 'When everyone has joined, select **Revoke**.' },
          ],
          result: 'Each person who enters the code joins the unit with its role. The code shows how many times it was used.',
          mistakes: ['Posting a join code where people outside the group can see it. Anyone signed in who has it can join; revoke it once the group has joined.'],
          troubleshooting: [
            { problem: 'The code no longer works.', fix: 'It was used up, expired or was revoked. Create a new one.' },
            { problem: 'You lost the code before copying it.', fix: 'Vantage keeps only a fingerprint of it. Revoke it and create another.' },
          ],
          permissions: MEMBERS,
        },
      ],
    },
    {
      id: 'roster',
      title: 'Keeping the roster right',
      paragraphs: [
        '**Personnel → Roster** lists the Marines in the unit in view, each with their billet, supervisor, team and dates. Search it by name, rank, military occupational specialty (MOS), billet or supervisor, and use its tabs to find those with no supervisor, no billet or an assignment ending within 90 days. Where you may manage members, you enroll Marines you already lead elsewhere, change an assignment, and move Marines between teams.',
      ],
      workflows: [
        {
          id: 'change-assignment',
          title: 'Change a Marine’s assignment',
          purpose: 'Keep each Marine’s billet, supervisor and dates current, so reports and reviews reach the right people.',
          when: 'A Marine takes a new billet, gets a new supervisor, or their assignment dates change.',
          needs: ['The new billet, supervisor or dates.'],
          steps: [
            { text: 'Open **Personnel → Roster** and find the Marine.' },
            { text: 'Select the change button beside the Marine, which shows a pen, and set the billet, dates, supervisor and check-in day.' },
            { text: 'Select **Save**, or **Save draft** to keep the change to yourself without applying it.' },
            { text: 'To change several Marines at once, select the box beside each, choose **Change all**, pick one change, and select **Preview**. It applies only if every one of them can be changed.' },
          ],
          result: 'The assignment is changed and added to the Marine’s history.',
          mistakes: ['Leaving a Marine with no supervisor. Use the roster’s tab for Marines with no supervisor to find them.'],
          troubleshooting: [
            { problem: 'Change is not offered beside a Marine.', fix: 'Changing an assignment takes Manage members in their unit.' },
          ],
          permissions: MEMBERS,
        },
        {
          id: 'enroll-move',
          title: 'Enroll a Marine you lead, or move one to another team',
          purpose: 'Put a Marine in the unit or team where they work, keeping their account and records.',
          when: 'A Marine you lead elsewhere joins this unit, or a Marine moves between teams.',
          needs: ['The Marine, and the unit or team they go to.'],
          steps: [
            { text: 'To enroll, open **Personnel → Roster**, select **Enroll an existing account**, find the Marine by username or last name, choose their **Role** and **Billet**, and select **Enroll**.' },
            { text: 'For anyone else with an account, type their username under **Anyone else, by username**. Choose **Send an invitation**, which waits in their notices until they accept it, or **Add them now** if they are already in your Unit Instance. Either way they are told who did it.' },
            { text: 'To move, select the move button beside the Marine, which shows two arrows. Pick the **New team**, and decide whether to **Take their shared entries with them**. Select **Move**.' },
          ],
          result: 'The Marine is in the new unit or team at once. Enrolling or adding them leaves them signed in. A move signs them out, and they see the new team when they sign in again. Their roles move with them where the new team has the same role and you may grant it. A role given until a date keeps that date.',
          mistakes: ['Moving a Marine without telling them their claimed work was released. Open work they claimed on the old team goes back to its queue.', 'Leaving the new assignment without dates. The assignment start and end stay with the old team, so set them again in the new one.'],
          troubleshooting: [
            { problem: 'Nobody you lead matches.', fix: 'Enrolling is for Marines you already lead in another unit you manage. Use **Anyone else, by username** for everyone else.' },
            { problem: 'Vantage says the account is not in this Unit Instance and cannot be added directly.', fix: 'Adding skips the person’s consent, so it only reaches people already in your Unit Instance. Choose **Send an invitation** instead; they join when they accept it.' },
            { problem: 'The Marine’s old entries did not move.', fix: 'Unless you took them along, shared entries stay with the old team, where the work was done, read-only, and still count toward the command.' },
          ],
          permissions: MEMBERS,
        },
      ],
    },
    {
      id: 'console-people',
      title: 'People in the Unit Manager console',
      paragraphs: [
        'The console’s **People** page lists everyone in the Unit Instance. For each person a Unit Manager can unlock an account after too many failed sign-in attempts, sign them out everywhere, record their electronic data interchange personal identifier (EDIPI) for Common Access Card (CAC) sign-in, see why they can do what they can, and take them out of the Unit Instance. A Lead Unit Manager also grants and removes Unit Instance roles. The **Imports and exports** page imports accounts from a roster, and **Personnel feed** loads the roster extract.',
      ],
      workflows: [
        {
          id: 'help-member',
          title: 'Unlock a member, sign them out, or record their EDIPI',
          purpose: 'Get a member back into Vantage, or end their sessions, without waiting on Vantage support.',
          when: 'A member is locked out after failed attempts, a device is lost, or a member cannot sign in with their CAC.',
          needs: ['The member, and for CAC sign-in, their ten-digit EDIPI.'],
          steps: [
            { text: 'In the Unit Manager console, select **People** under People and units, and search for the member.' },
            { text: 'Select **Unlock** to lift the failed-attempt lock, or **Sign out** to end every open session.' },
            { text: 'To record the EDIPI their card signs in with, select **EDIPI**, enter the ten digits and save.' },
            { text: 'To see why they can do something, select **Why can they?**.' },
          ],
          result: 'The member can sign in again, or every session they had is ended; nothing else about their account changes.',
          mistakes: ['Unlocking an account without knowing who asked. Confirm the person’s identity first; an unlock lifts the lock at once.'],
          troubleshooting: [
            { problem: 'The member still cannot sign in with their CAC.', fix: 'Check the EDIPI against their card. If it is right, the card may be expired or revoked.' },
            { problem: 'EDIPI is not offered.', fix: 'Recording an EDIPI takes the Personnel feed permission.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers whose roles carry Members to unlock and sign out, and Personnel feed to record an EDIPI.',
        },
        {
          id: 'remove-member',
          title: 'Take a person out of the Unit Instance',
          purpose: 'End a person’s place in every unit of the Unit Instance when they leave.',
          when: 'A Marine leaves the command and the personnel feed has not separated them.',
          needs: ['The person.'],
          steps: [
            { text: 'In the Unit Manager console, select **People** and find the person.' },
            { text: 'Select **Remove**, read what happens, and select **Remove** to confirm.' },
          ],
          result: 'They leave every unit of the Unit Instance: their unit roles and Unit Instance roles end, the work they held is released, and what they shared stays with the units. Their account and their own records stay theirs.',
          mistakes: ['Removing a person who only changed teams. Move them instead, so their roles and work follow.'],
          troubleshooting: [
            { problem: 'Remove is not offered.', fix: 'Removing members takes the Members permission in the Unit Instance.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers, whose roles carry Members.',
        },
        {
          id: 'grant-instance-role',
          title: 'Grant or remove a Unit Instance role',
          purpose: 'Name who runs the Unit Instance: Lead Unit Managers, Unit Managers, Records Officers and Unit Auditors.',
          when: 'A Unit Manager is appointed or leaves, or someone acts in the billet for a time.',
          needs: ['An active member, the role, and an end date if the role is acting or covers leave.'],
          steps: [
            { text: 'In the Unit Manager console, select **People**, then **Grant a role**.' },
            { text: 'Choose the **Person** and the **Role**. Set **Until** for an acting billet or a leave period.' },
            { text: 'Select **Grant**. To end a role, select **Remove** beside it.' },
          ],
          result: 'The person is told, and holds the role from their next sign-in. A Unit Instance role runs the Unit Instance; it never reads Marines’ records.',
          mistakes: ['Leaving one Lead Unit Manager. Name a second, so someone covers leave and moves.'],
          troubleshooting: [
            { problem: 'You cannot grant or remove your own role.', fix: 'Nobody grants or removes their own Unit Instance role. Ask another Lead Unit Manager.' },
          ],
          permissions: 'Lead Unit Managers.',
        },
        {
          id: 'import-accounts',
          title: 'Import accounts from a roster',
          purpose: 'Create accounts for a whole unit at once, each in its unit with its role.',
          when: 'You set up a new Unit Instance, or a large group joins that has no accounts.',
          needs: ['An .xlsx or .csv file with a header row. Username, First Name and Last Name are required; Rank, Command, Team, Email, Temporary Password, Role and Billet are used when present.'],
          steps: [
            { text: 'In the Unit Manager console, select **Imports and exports** under Data, and choose **Import accounts**.' },
            { text: 'Choose the roster file and read the plan: who will be created, who already exists, and who is skipped.' },
            { text: 'Select the **Create** button, which counts the accounts.' },
            { text: 'If Vantage made temporary passwords, select **Download them** now; they are shown only once. Hand each person theirs privately.' },
          ],
          result: 'The accounts exist in their units. Each person signs in with their temporary password and chooses their own.',
          mistakes: ['Sending temporary passwords by an open channel. Hand each one privately; a temporary password is changed at first sign-in.'],
          troubleshooting: [
            { problem: 'Vantage held back roles that read records.', fix: 'You created those accounts, and they have not signed in with their own CAC or organizational sign-in yet. Another Unit Manager or the chain of command grants those roles.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers, whose roles carry Members.',
        },
        {
          id: 'personnel-feed',
          title: 'Load the personnel feed',
          purpose: 'Keep names, ranks and EAS dates current from the official roster, and separate people who left.',
          when: 'Each time a new roster extract is available, such as monthly.',
          needs: ['The roster extract, as comma-separated values (CSV), tab-separated text or JavaScript Object Notation (JSON), with an EDIPI column.'],
          steps: [
            { text: 'In the Unit Manager console, select **Personnel feed** under Data.' },
            { text: 'Under **Load a roster extract**, name the **Source** and paste the **Extract**. It must list the whole Unit Instance.' },
            { text: 'Select **See what would change**. Read the names under **Would be separated**, the changed records, the rows that could not be read, and the ones held for a person to look at.' },
            { text: 'Select **Apply this roster**. Everyone on the roster whom the extract leaves out is separated: they leave their units, and an account that belongs to no other Unit Instance is turned off.' },
            { text: 'Where that would be more than a fifth of the roster, Vantage holds them back and asks. Select **The extract really is the whole Unit Instance: separate them** only if it is.' },
          ],
          result: 'The message **Roster applied.** appears. Names, ranks and EAS dates are current, and the accounts the feed maintains show their rank and unit read-only to their owners.',
          mistakes: ['Applying an extract of one section. Everyone it leaves out is separated, so read the names under **Would be separated** first.'],
          troubleshooting: [
            { problem: 'Rows could not be read.', fix: 'Each row needs an EDIPI, a last name and a first name; other columns are matched by common header names. Nothing about the people on those rows was changed. Correct the extract and load it again.' },
            { problem: 'Someone was separated who still serves here.', fix: 'Load an extract that lists them as active. Their units, their roles and the account the separation turned off come back.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers whose roles carry Personnel feed.',
        },
      ],
    },
    {
      id: 'administrator-help',
      title: 'Sign-in help from Vantage staff',
      paragraphs: [
        'Vantage Administrators and Vantage Support help anyone on Vantage sign in, from **Accounts** in the Vantage Administrator console: unlocking an account, issuing a temporary password, resetting a second factor, sending a sign-in link, ending sessions, or correcting the EDIPI a card signs in with. Every action is written to the platform audit trail. Where the person holds authority, a temporary password, a second-factor reset or a CAC change waits for a second member of Vantage staff to approve it.',
      ],
      workflows: [
        {
          id: 'admin-sign-in-help',
          title: 'Help a person sign in again',
          purpose: 'Restore a person’s access after a lockout, a lost device or a wrong EDIPI.',
          when: 'A help request reaches Vantage support, and the person’s identity has been confirmed.',
          needs: ['The person’s username, name, email or EDIPI.', 'For a CAC change, or a change that waits for approval, the reason: the ticket number and how identity was confirmed.'],
          steps: [
            { text: 'In the Vantage Administrator console, select **Accounts** and search for the person.' },
            { text: 'Choose the action: **Unlock**, **Temp password**, **Reset 2FA** to clear their second factor, **Email sign-in**, **Sign out**, or **CAC link** to correct their EDIPI.' },
            { text: 'Read the confirmation and select its button: **Unlock**, **Set password**, **Reset**, **Send** or **Sign out**. **CAC link** asks for the **EDIPI** and **Why**; select **Save**.' },
            { text: 'Where the person holds authority, a temporary password, a second-factor reset or a CAC change needs a second member of Vantage staff. Say **Why**, select **Ask for approval**, and once they approve, select **Carry out** under **Approvals**.' },
            { text: 'For a temporary password, copy it at once and give it to the person by a channel you trust. It is shown once, and they choose their own at sign-in.' },
          ],
          result: 'The person can sign in again. The action is in the platform audit trail, with its reason where one was asked.',
          mistakes: ['Changing an EDIPI that is not wrong. A changed EDIPI signs the person out everywhere and makes them prove the new one with their card.'],
          troubleshooting: [
            { problem: 'The person’s Unit Manager could fix it.', fix: 'Unlocks, sign-outs and EDIPI entries inside a Unit Instance are also done by its Unit Managers in the Unit Manager console.' },
          ],
          permissions: 'Lead Vantage Administrators, Vantage Administrators and Vantage Support. Only a Lead Vantage Administrator changes the sign-in of another member of Vantage staff.',
        },
      ],
    },
  ],
};
