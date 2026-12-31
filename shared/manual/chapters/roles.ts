import { EVERY_READER, type ManualChapter } from '../model.ts';

const MANAGES_ROLES = 'People whose role in the unit carries Manage roles, for roles below their own; and Unit Managers with the Unit roles permission, for roles below the Unit Leader. Nobody gives themselves a role that reads records this way.';

export const ROLES: ManualChapter = {
  id: 'roles',
  number: 4,
  title: 'User roles and permissions',
  readers: EVERY_READER,
  summary: 'The three kinds of authority in Vantage, what stays private and what is shared, the permissions a unit role can carry, and how leaders create, grant and remove roles.',
  sections: [
    {
      id: 'kinds-of-authority',
      title: 'Three kinds of authority',
      paragraphs: [
        'What a person may see and do in Vantage follows from the roles they hold, never from their rank or billet alone. There are three kinds of role, and they are kept apart: none of them carries the others, and only a unit role can let someone read what Marines record.',
        'Authority is decided by the server for every request, from the session of the person making it. A button that is hidden from you is not what stops you; the server would refuse the request all the same.',
      ],
      table: {
        caption: 'The three kinds of role',
        columns: ['Kind', 'Held in', 'What it governs', 'Who grants it'],
        rows: [
          ['Unit role', 'One unit, and every unit beneath it', 'The unit’s work and records: what its members share, its tasking, its roster and its administration.', 'A leader of the unit who may manage roles, or a Unit Manager.'],
          ['Unit Instance role', 'One Unit Instance', 'How the Unit Instance is run: its units, members, configuration, roster feed, retention and audit trail. Never the content of Marines’ records.', 'A Lead Unit Manager, or a Vantage Administrator.'],
          ['Vantage Administrator role', 'The whole service', 'The service itself: Unit Instances, settings, maintenance, account support and backups. Never the content of Marines’ records.', 'The Lead Vantage Administrator.'],
        ],
      },
    },
    {
      id: 'private-and-shared',
      title: 'What stays private and what is shared',
      paragraphs: [
        'Every entry you record is either private or shared. A new entry starts private unless you changed **New entries are** under **Settings → Appearance**. You choose for each entry under **Who can see this**: **Only me**, which no leader, Unit Manager or Vantage Administrator can read through the application, or **Share with unit**, which members of that unit can read if one of their roles carries the **View shared records** permission.',
        'Some records are shared from the start because they belong to the unit as much as to you: duty is shared with the unit it was stood for, and a counseling or an award recommendation a leader writes for you is shared with the unit it was written in.',
        'Each time someone else opens your data, Vantage writes it down. You can read that list yourself, so you never have to ask what anyone looked at.',
      ],
      workflows: [
        {
          id: 'see-who-opened',
          title: 'See who has opened your records',
          purpose: 'Check every time someone else opened your data.',
          when: 'You want to know who has read your records, or something you shared was opened unexpectedly.',
          needs: ['Nothing.'],
          steps: [
            { text: 'Open **Settings → Security**.' },
            { text: 'Scroll to **Who has looked at your record**. Each line says who opened your data, what they opened and when.' },
          ],
          result: 'You see every open of your data by someone else. If nobody has opened it, the panel says so.',
          mistakes: ['Expecting your own opens to be listed. The list holds other people’s, since you may always read your own record.'],
          troubleshooting: [
            { problem: 'You see an open you did not expect.', fix: 'Note who and when, then raise it with your chain of command or ask Vantage support through **Help → Support**. The unit’s access log holds the same entry.' },
          ],
          permissions: 'Everyone, for their own record.',
        },
      ],
    },
    {
      id: 'unit-roles',
      title: 'Unit roles',
      paragraphs: [
        'A unit role is a named set of permissions held in one unit. A role above the default Marine role also applies in every unit beneath the one it was granted in, never above it; the Marine role stays in its own unit. A person may hold several roles, and holds every permission any of them carries.',
        'Every unit has a **Unit Leader**, who holds every permission in the unit and the units beneath it, except approving their own duty. Each unit also starts with five standard roles, which its leaders may change or add to. A role’s position orders it: a person who may manage roles manages only the roles below their own highest position.',
      ],
      screen: 'roles-page',
      table: {
        caption: 'The standard unit roles',
        columns: ['Role', 'What it is for'],
        rows: [
          ['Marine', 'Everyone in the unit holds it. They see their own record and the unit roster, and claim and resolve work.'],
          ['NCO', 'For noncommissioned officers (NCOs): sees shared work, and posts tasks and goals for the unit.'],
          ['Fire Team Leader', 'Adds opening members’ records and counseling them to what an NCO may do.'],
          ['SNCO', 'For staff noncommissioned officers (SNCOs): corrects shared records, exports unit data, reviews duty and reads the unit’s access log.'],
          ['SNCOIC', 'For the staff noncommissioned officer in charge (SNCOIC): also runs the unit’s administration, its members, roles and units, and the support queue.'],
          ['Unit Leader', 'Every permission in the unit and the units beneath it, except approving their own duty. Held by the unit’s leader.'],
        ],
      },
    },
    {
      id: 'permissions',
      title: 'The permissions a unit role can carry',
      paragraphs: [
        'Each permission allows one thing, and none of them allows reading a private entry. The table lists them in the groups the role editor shows.',
      ],
      table: {
        caption: 'Unit permissions',
        columns: ['Permission', 'What it allows'],
        rows: [
          ['View unit', 'See the unit and its roster.'],
          ['View shared records', 'See work members have shared with the unit. Never private entries.'],
          ['Open member records', 'Open a Marine’s full page, readiness and evaluation input. Every open is written to the access log.'],
          ['View access log', 'See who has been reading records in the unit.'],
          ['Post tasks and projects', 'Assign tasking and projects to members of the unit.'],
          ['Post goals', 'Set targets the whole unit can see and track against.'],
          ['Edit others’ records', 'Correct a Marine’s shared entry. Never a private one.'],
          ['Counsel members', 'Record counselings, award recommendations and duty for members of the unit.'],
          ['Export unit data', 'Download unit records, dashboards and command briefs.'],
          ['Claim work', 'Take a document off the queue to show you are working it. Does not let you change its figures.'],
          ['Edit work detail', 'Change a document’s own fields. Values from an imported sheet stay read-only for everyone.'],
          ['Resolve work', 'Close a document out, or reopen one that was closed too early.'],
          ['Reassign work', 'Move a document to someone else, or release a claim somebody is sitting on.'],
          ['Review duty', 'Approve, return or reject duty stood for the unit, with View shared records to read it. Never your own duty.'],
          ['Override duty points', 'Approve duty with other points than the scoring gives, with a written reason that is kept. Never your own duty.'],
          ['Approve own duty', 'Approve duty you stood yourself, at the points the scoring gives. Only a role made with it carries it, and only when someone else granted you that role.'],
          ['Work the support queue', 'Read and answer help requests. Never the contents of anyone’s email.'],
          ['Manage members', 'Invite Marines, enroll existing accounts, and move them between units.'],
          ['Manage roles', 'Create roles and grant them, below your own.'],
          ['Manage units', 'Rename the unit and create or archive the units beneath it.'],
          ['Full unit authority', 'Every permission in the unit and those beneath it, as its Unit Leader holds, except approving your own duty.'],
        ],
      },
      workflows: [
        {
          id: 'create-role',
          title: 'Create a unit role',
          purpose: 'Give a group of people in a unit exactly the permissions their work needs.',
          when: 'None of the unit’s roles fits a billet, such as a Marine who works the support queue without leading anyone.',
          needs: ['The unit, in view at the top of the menu.', 'The permissions the role should carry, and a name people will recognize.'],
          steps: [
            { text: 'Open **Administration → Roles**. The page lists the roles of the unit in view.' },
            { text: 'Select **New role**.', screen: 'role-editor' },
            { text: 'Enter a **Name**, and a **Description** that says who the role is for.' },
            { text: 'Leave **Position and colour** closed unless the order of the roles is wrong. Open it to set the **Position**, which must be lower than your own highest role in the unit, or to choose a **Color**. The **Position** field shows the range you may use.' },
            { text: 'Select a standard role after **Start from:** to begin with its permissions, then tick or clear each permission under its group.' },
            { text: 'Select **Save role**.' },
          ],
          result: 'The message **Role saved.** appears and the role is listed, held by nobody yet.',
          mistakes: [
            'Giving a role **Open member records** or **Export unit data** when the work only needs shared records. Grant the least the billet needs.',
            'Expecting to add **Approve own duty** later. A role names it when it is made; to give it, make a new role.',
          ],
          troubleshooting: [
            { problem: 'New role is not shown.', fix: 'Your roles in this unit do not carry **Manage roles**, or the unit in view is not the one you meant. Check the name at the top of the menu.' },
            { problem: 'The position is refused.', fix: 'Choose a number below your own highest role in the unit.' },
          ],
          permissions: MANAGES_ROLES,
        },
        {
          id: 'grant-role',
          title: 'Grant a role to a member',
          purpose: 'Give a member of the unit the permissions a role carries.',
          when: 'Someone takes a billet that needs more than the Marine role, such as an NCO who will post tasks, or covers for a leader while they are away.',
          needs: ['The person, already a member of the unit.', 'For an acting billet or a leave period, the last day the role should last, up to a year away.'],
          steps: [
            { text: 'Open **Administration → Roles** with the unit in view.' },
            { text: 'On the role, select **Add person**.' },
            { text: 'In the dialog named for the role, choose the person in **Member**.' },
            { text: 'To end the role on a set day, choose the day in **Until**. Leave it empty for a role with no end.' },
            { text: 'Select **Add**.' },
          ],
          result: 'The message **Role granted.** appears and the person is listed under **Held by**. The role applies at once and they stay signed in. Removing a role signs them out.',
          mistakes: ['Granting a role in a team when it was needed across the command. A role applies in the unit it is granted in and the units beneath it, so grant it at the highest unit it is needed in.'],
          troubleshooting: [
            { problem: 'The person is not in the Member list.', fix: 'They are not a member of this unit yet, or they hold the role already. Invite them first (chapter 14).' },
            { problem: 'Add person is not shown on the role.', fix: 'The role is above your own, or it is the Unit Leader or the default Marine role, which are not granted this way.' },
          ],
          permissions: MANAGES_ROLES,
        },
        {
          id: 'remove-role',
          title: 'Remove a role from a member',
          purpose: 'End the permissions a role gave someone.',
          when: 'Someone leaves a billet, or an acting role should end before its set day.',
          needs: ['Nothing beyond the person and the role.'],
          steps: [
            { text: 'Open **Administration → Roles** with the unit in view.' },
            { text: 'Under the role’s **Held by**, select **Remove** beside the person.' },
            { text: 'Read the confirmation, then select **Remove**.' },
          ],
          result: 'The message **Role removed.** appears. The person is signed out at once, and the role ends now.',
          mistakes: ['Trying to remove the default Marine role to take someone out of a unit. The Marine role comes with membership; remove them from the unit’s roster instead.'],
          troubleshooting: [
            { problem: 'Remove is not shown.', fix: 'The role is above your own, or it is the Unit Leader role. A unit’s leadership is handed over under **Administration → Units**.' },
          ],
          permissions: MANAGES_ROLES,
        },
        {
          id: 'change-role',
          title: 'Change or delete a role',
          purpose: 'Correct what a role allows, or retire a role nobody should hold.',
          when: 'A role carries a permission it should not, or the billet it was made for no longer exists.',
          needs: ['Nothing beyond the role.'],
          steps: [
            { text: 'Open **Administration → Roles** with the unit in view.' },
            { text: 'To change the role, select **Edit** on it, change its fields or permissions, and select **Save role**.' },
            { text: 'To retire it, select **Delete** on it, read the confirmation, and select **Delete**.' },
          ],
          result: 'A changed role applies at once: everyone who holds it is signed out and picks up the change at their next sign-in. A deleted role is gone, and everyone who held it loses its permissions.',
          mistakes: ['Changing a role many people hold in the middle of the working day. Everyone holding it is signed out; warn them first.'],
          troubleshooting: [
            { problem: 'A permission’s box cannot be ticked.', fix: 'It is **Approve own duty**, which only a new role can name. Make a new role with it instead.' },
          ],
          permissions: MANAGES_ROLES,
        },
      ],
    },
    {
      id: 'unit-instance-roles',
      title: 'Unit Instance roles',
      paragraphs: [
        'A Unit Instance role runs one command’s space on Vantage from the Unit Manager console. Lead Unit Managers and Unit Managers are its Unit Managers; Records Officers and Unit Auditors hold narrower roles. None of these roles reads Marines’ records: a Unit Manager who also needs to read them holds a unit role as well. Chapter 14 shows how the roles are assigned.',
      ],
      table: {
        caption: 'Unit Instance roles',
        columns: ['Role', 'What it does'],
        rows: [
          ['Lead Unit Manager', 'Everything a Unit Manager does, and also assigns the Unit Instance’s roles, decides whether Vantage support needs approval to look, and runs retention, legal holds and the privacy inventory. The Unit Owner holds it.'],
          ['Unit Manager', 'Runs the structure and configuration: members, units and teams, billets, unit roles, duty and training configuration, work settings, the personnel feed and its exports. Reads the audit trail.'],
          ['Records Officer', 'Retention schedules, legal holds, the privacy inventory and the audit trail.'],
          ['Unit Auditor', 'Reads the audit trail and the privacy inventory. Changes nothing.'],
        ],
      },
    },
    {
      id: 'vantage-roles',
      title: 'Vantage Administrator roles',
      paragraphs: [
        'The people who run the service hold Vantage roles and work in the Vantage Administrator console. They do not read the content of Marines’ records. When Vantage support needs to look at a Unit Instance’s data to help it, they ask for time-limited, read-only access with a reason, and the Unit Instance decides whether that needs its approval.',
      ],
      table: {
        caption: 'Vantage roles',
        columns: ['Role', 'What it does'],
        rows: [
          ['Lead Vantage Administrator', 'Everything at service level, including granting the other Vantage roles and backups.'],
          ['Vantage Administrator', 'Unit Instances and their Unit Managers, service settings, controlled maintenance, account support, email and integrity. Not Vantage roles, not backups.'],
          ['Vantage Support', 'Account sign-in help and the support queue, and may request access to a Unit Instance.'],
          ['Vantage Auditor', 'Reads the service’s audit trail and verifies integrity. Changes nothing.'],
        ],
      },
    },
  ],
};
