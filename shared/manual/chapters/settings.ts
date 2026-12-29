import { type ManualChapter } from '../model.ts';

const MANAGER = 'Lead Unit Managers and Unit Managers, whose roles carry Unit configuration. Other Unit Instance roles see these settings without changing them.';

export const SETTINGS: ManualChapter = {
  id: 'unit-settings',
  number: 13,
  title: 'Configuring unit settings',
  readers: ['unitOwner', 'administrator', 'leader'],
  summary: 'How a Unit Manager sets up a Unit Instance in the Unit Manager console: its units, billets, modules, duty, training, error reports, document guidance, work settings and look, how a change is saved now or held as a draft, and how an earlier value is put back.',
  sections: [
    {
      id: 'how-settings-work',
      title: 'How settings are changed',
      paragraphs: [
        'A Unit Instance’s settings live in the Unit Manager console, under People and units, Work and Configuration. Each page shows to the Unit Instance roles that use it, and Unit Managers change it. Unit leaders also create and archive the units beneath their own under **Administration → Units**, and each person sets their own preferences in **Settings** (chapter 2).',
        '**Save** puts a change in force at once. **Save as draft** holds it, with other drafts, under **Unpublished changes** at the top of the console until someone publishes them together, so related changes take effect at the same moment. Every setting keeps its history, who changed it and what it replaced, and an earlier value can be put back. Every change is also written to the audit trail.',
      ],
      workflows: [
        {
          id: 'change-setting',
          title: 'Change a setting now or as a draft',
          purpose: 'Change how the Unit Instance works, at once or together with related changes.',
          when: 'Your command changes a policy, such as how long a claim on work holds, or you prepare several changes to take effect together.',
          needs: ['The new value, and the authority for the change if your command records one.'],
          steps: [
            { text: 'Open the Unit Manager console and the page that holds the setting, such as **Work and reports** under Work.' },
            { text: 'Change the value. Select **Save** to put it in force now, or **Save as draft** to hold it.' },
            { text: 'To publish drafts, select **Preview** in the **Unpublished changes** bar at the top of the console and read what each setting holds now and will hold.' },
            { text: 'Select **Publish**, and confirm. To drop them instead, select **Discard**.' },
          ],
          result: 'A saved or published change is in force at once, checked as if it were typed now, and kept in its setting’s history and the audit trail.',
          mistakes: ['Leaving drafts unpublished. Nothing changes until they are published; check the bar before you leave the console.'],
          troubleshooting: [
            { problem: 'The bar says some drafts are for a role you do not hold.', fix: 'You can publish or discard only the drafts your role covers. Ask a person who holds the other role.' },
            { problem: 'The page says your Unit Instance role shows these settings and a Unit Manager changes them.', fix: 'Your role reads the settings without changing them. Ask a Unit Manager.' },
          ],
          permissions: MANAGER,
        },
        {
          id: 'put-back',
          title: 'Put back an earlier value',
          purpose: 'Undo a change by restoring what a setting held before.',
          when: 'A change was wrong, or a trial is over.',
          needs: ['The setting, and the value to restore.'],
          steps: [
            { text: 'On the setting’s page, open its **History**.' },
            { text: 'Find the change that shows the value under **Before**, and select **Put back** beside it.' },
            { text: 'Select **Put back** again to confirm.' },
          ],
          result: 'The earlier value is in force again. The history keeps it as a new change made by you, beside the value it replaced.',
          mistakes: ['Expecting the history to rewind. Putting a value back is a new change, checked as if you had typed it now.'],
          troubleshooting: [
            { problem: 'The history says the setting was not changed from the console.', fix: 'It holds the value the deployment sets. There is nothing earlier to put back.' },
          ],
          permissions: MANAGER,
        },
      ],
    },
    {
      id: 'structure',
      title: 'Units, teams and billets',
      paragraphs: [
        'A Unit Instance holds units and, beneath them, teams such as a squad or a fire team. Authority flows down: leading a command reaches every team beneath it, and leading a team reaches nothing above it. Each unit’s leader holds the Unit Leader role there. Billets are the positions your units staff, such as a budget analyst; a member’s billet is chosen from the list, and a billet nobody holds shows as vacant.',
      ],
      workflows: [
        {
          id: 'manage-units',
          title: 'Create a unit or team and name its leader',
          purpose: 'Make the Unit Instance’s structure match the command’s, so roles and records reach the right people.',
          when: 'The command stands up a section or team, a leader changes, or a unit is disbanded.',
          needs: ['Where the unit sits, its name and echelon, and who leads it.'],
          steps: [
            { text: 'In the Unit Manager console, select **Units and teams** under People and units. A unit leader uses **Administration → Units** instead.' },
            { text: 'Select **New unit** for a unit beneath one you manage, or **New team** under the unit it belongs to. Give its name and echelon, and save it.' },
            { text: 'In the console, select **Set leader** beside the unit and choose an active member. A unit you create as a Unit Manager is led from above until you name its leader; one you create where you lead through the chain of command is yours to lead.' },
            { text: 'On **Administration → Units**, select **Transfer** beside the unit to hand it to one of its members. The unit’s leader or a Unit Manager does this.' },
            { text: 'To close a unit, select **Archive** beside it on either page.' },
          ],
          result: 'The unit or team is in the structure, and its leader holds the Unit Leader role there from their next sign-in.',
          mistakes: ['Moving a unit without meaning to move what is beneath it. Moving a unit takes the units beneath it along.'],
          troubleshooting: [
            { problem: 'A former leader still reaches the unit.', fix: 'Set leader removes the Unit Leader role and signs them out; Transfer leaves their other roles. Remove any role they no longer need (chapter 4).' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers, whose roles carry Units, for the whole Unit Instance. Unit leaders whose role carries Manage units, for the units beneath their own.',
        },
        {
          id: 'manage-billets',
          title: 'List billets and assign who holds them',
          purpose: 'Keep the billets your units staff, and see which are vacant.',
          when: 'You set up the Unit Instance, the table of organization changes, or a Marine takes a billet.',
          needs: ['The billets and the unit each belongs to.'],
          steps: [
            { text: 'In the Unit Manager console, select **Billets** under People and units.' },
            { text: 'Select **New billet**, give its title, code and unit, or any unit, and save it.' },
            { text: 'In the billet roster, select **Assign** beside a billet and choose the member who holds it.' },
          ],
          result: 'The billet is listed, members’ billets are chosen from the list, and each billet shows who holds it or that it is vacant.',
          mistakes: ['Retiring a billet someone holds and expecting it to clear. Whoever holds a retired billet keeps it until it is changed.'],
          troubleshooting: [
            { problem: 'No billets are listed for a unit.', fix: 'Add billets for that unit, or for any unit, under **New billet**.' },
          ],
          permissions: MANAGER,
        },
      ],
    },
    {
      id: 'modules',
      title: 'Modules',
      paragraphs: [
        'Modules are the parts of Vantage the Unit Instance offers its members, such as Correspondence, Error reports, Duty or Goals. Each module is on, off, or follows what the service chose. A module that is off leaves the menu, search, the shortcuts and Today’s reminders, and its pages say so; nothing in it is deleted, it stays in exports and on the record, and turning it on again brings it all back. A module decides what is offered, never who may read what: permissions do that.',
      ],
      screen: 'console-modules',
      workflows: [
        {
          id: 'set-modules',
          title: 'Turn a module on or off',
          purpose: 'Offer your members only the parts of Vantage your command uses.',
          when: 'Your command starts or stops using a part of Vantage, such as duty scoring or correspondence.',
          needs: ['Which modules your command uses.'],
          steps: [
            { text: 'In the Unit Manager console, select **Modules** under Configuration.' },
            { text: 'Beside each module, choose **On**, **Off**, or **Follow** to use what the service chose.' },
          ],
          result: 'The change is saved at once, and members see it straight away.',
          mistakes: ['Turning a module off to hide records. A module decides what is offered; who may read records is set by roles.'],
          troubleshooting: [
            { problem: 'A module changed though nobody here changed it.', fix: 'A module on **Follow** changes when the service does. Choose **On** or **Off** to decide it yourselves.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers, whose roles carry Unit Instance settings.',
        },
      ],
    },
    {
      id: 'work-config',
      title: 'Duty, training, error reports and work',
      paragraphs: [
        'The pages under Work set what your units work with: the kinds of duty they stand and the points each earns, the training your Marines must hold, the kinds of error report your units file, your command’s document guidance, and how the queue and reports behave. Duty, training and error report pages can start from a standard list. A retired item is kept and can be restored.',
        'Duty is scored by versions. A new scoring version starts from the latest one and takes effect on its date; duty stood before it keeps the points of its day. Once published a version cannot be changed, but until it takes effect it can be withdrawn.',
      ],
      workflows: [
        {
          id: 'duty-config',
          title: 'Set the duty types and how duty is scored',
          purpose: 'Give your Marines the kinds of duty they stand, and the points each earns.',
          when: 'You set up the Unit Instance, or your command changes its duty policy.',
          needs: ['The kinds of duty your command stands.', 'The points each earns, any multipliers such as for a holiday, and the date the scoring takes effect, with its authority.'],
          steps: [
            { text: 'In the Unit Manager console, select **Duty** under Work.' },
            { text: 'Select **Add the standard list**, or **New duty type** and give its **Name**, **Code** and **Description**.' },
            { text: 'Under **Scoring**, select **New version**. Set the day it **Takes effect**, write **Why it changes**, and set the **Points by duty type** and any **Multipliers**.' },
            { text: 'Under **Try it**, choose a duty and its hours to see the points it would earn. Then select **Publish**.' },
          ],
          result: 'Marines record duty of these types, and duty stood from the version’s date earns its points.',
          mistakes: ['Publishing a version with the wrong date. Withdraw it before it takes effect, then publish a corrected one.'],
          troubleshooting: [
            { problem: 'The page says no version is in force, so duty earns no points.', fix: 'Publish a scoring version. Duty types need a version that scores them.' },
            { problem: 'A new version cannot be started.', fix: 'Add duty types first; a version scores the ones in use.' },
          ],
          permissions: MANAGER,
        },
        {
          id: 'training-config',
          title: 'Set the training your Marines must hold',
          purpose: 'Make the unit’s training requirements visible to every Marine and leader, with who is current.',
          when: 'You set up the Unit Instance, or a new requirement is ordered, such as annual training.',
          needs: ['Each requirement, the units it applies to, and how often it recurs.'],
          steps: [
            { text: 'In the Unit Manager console, select **Training** under Work.' },
            { text: 'Select **New requirement**. Give the requirement and its kind, choose the units it **Applies to**, and how it **Recurs**: once, every year, or every set number of months.' },
            { text: 'Save it.' },
          ],
          result: 'The requirement is listed, and the Training report shows where each Marine stands against it.',
          mistakes: ['Applying a requirement to every unit when it binds one section. Choose the units it applies to.'],
          troubleshooting: [
            { problem: 'A requirement no longer applies.', fix: 'Retire it. It is kept and can be restored.' },
          ],
          permissions: MANAGER,
        },
        {
          id: 'error-report-config',
          title: 'Set the kinds of error report your units file',
          purpose: 'Give your units the report series they file and compare (chapter 8).',
          when: 'You set up the Unit Instance, or your units start filing a new kind of report.',
          needs: ['Each report’s code, name and what it holds.'],
          steps: [
            { text: 'In the Unit Manager console, select **Error reports** under Work.' },
            { text: 'Select **Add the standard list**, or **New error report type** and give its **Code**, **Name** and **Description**.' },
            { text: 'Save it.' },
          ],
          result: 'Units file reports of this kind under **Work → Error reports**, each a series of its own.',
          mistakes: ['Making a new type for a report you already file under another code. Use one type per report, so its series compares.'],
          troubleshooting: [
            { problem: 'A report type is no longer filed.', fix: 'Retire it. Its filed reports are kept, and it can be restored.' },
          ],
          permissions: MANAGER,
        },
        {
          id: 'case-guidance',
          title: 'Put your command’s guidance on file',
          purpose: 'Make your command’s approved procedures and validated workflows speak in every diagnosis, ranked above the training reference.',
          when: 'Your command approves a standing operating procedure (SOP), or a subject matter expert (SME) workflow is validated for its documents.',
          needs: ['What the guidance says to do, the document and paragraph it comes from, and who approved or validated it.', 'The day it takes effect, if it starts later.'],
          steps: [
            { text: 'In the Unit Manager console, select **Document guidance** under Work, then **Put guidance on file**.' },
            { text: 'Choose the **Kind of source**, the **Issue type** and the **Part of the diagnosis** it speaks to.' },
            { text: 'Write **What it says to do** in the source’s own terms, and give the **Citation**. If it starts on a later day, set **Effective**.' },
            { text: 'Say who stands behind it: **Approved by** for a procedure, or **Validated by** for a workflow.' },
            { text: 'Select **Put on file**.' },
          ],
          result: 'Every diagnosis of that kind in the Unit Instance cites the guidance, ranked below official policy and official system guidance and above the training reference.',
          mistakes: ['Putting a draft procedure on file. Only an approved SOP or a validated workflow belongs here; a diagnosis treats it as your command’s policy.'],
          troubleshooting: [
            { problem: 'Guidance is out of date.', fix: 'Select **Retire** beside it, give the reason, and select **Retire it**; it is kept with your reason. To replace it in one step, select **New wording** instead.' },
          ],
          permissions: MANAGER,
        },
        {
          id: 'work-settings',
          title: 'Set how the queue and reports behave',
          purpose: 'Decide how long a claim on work holds, who closes a verified document, and the period reports open on.',
          when: 'You set up the Unit Instance, or your command changes how it works documents.',
          needs: ['Your command’s policy for claims, verification and reporting periods.'],
          steps: [
            { text: 'In the Unit Manager console, select **Work and reports** under Work.' },
            { text: 'Under **Work queue**, set the hours in **A claim lapses after**.' },
            { text: 'Under **Who resolves a document**, turn **A second person resolves a verified document** on or off.' },
            { text: 'Under **Reports**, choose the **Default period** reports and records open on.' },
            { text: 'Select **Save**, or **Save as draft**, in each panel you changed.' },
          ],
          result: 'Claims lapse after the hours set, verified documents close as your command requires, and reports open on the period chosen until a member picks another.',
          mistakes: ['Expecting the default period to limit what anyone sees. It decides where a page opens, never what anyone can see.'],
          troubleshooting: [
            { problem: 'The hours are refused.', fix: 'A claim’s length must be between the least and most the page states.' },
          ],
          permissions: MANAGER,
        },
      ],
    },
    {
      id: 'instance',
      title: 'The Unit Instance’s name, look and support access',
      paragraphs: [
        'Under Configuration, **Settings** holds the Unit Instance’s name and short name, the welcome message its members see at the top of Today, and whether Vantage support must ask before looking inside it. **Branding** sets the palette, density and text size members see where they have not chosen their own, and the mark shown beside the Unit Instance’s name. **Dashboard layout** sets the panels members see on Today, and their order, where they have not arranged their own.',
      ],
      workflows: [
        {
          id: 'instance-identity',
          title: 'Set the name, welcome message and look',
          purpose: 'Make the Unit Instance recognizably your command’s, and greet its members.',
          when: 'You set up the Unit Instance, or the command renames itself or has something to tell every member.',
          needs: ['The name and short name, the welcome message, and a mark as a Portable Network Graphics (PNG) image if you use one.'],
          steps: [
            { text: 'In the Unit Manager console, select **Settings** under Configuration. Change the **Unit Instance name**, which is also its top unit’s name, and the **Short name**, and save.' },
            { text: 'Write the **Welcome message** and save it.' },
            { text: 'Select **Branding** to choose the **Palette**, **Density** and **Text size**, or **Upload a mark**.' },
            { text: 'Select **Dashboard layout** to arrange Today’s panels, and select **Save layout**.' },
          ],
          result: 'Members see the new name and look, and the welcome message at the top of Today until it changes. Each person may hide it; a changed one shows again.',
          mistakes: ['Using the welcome message for urgent notices. Post those as announcements (chapter 16), which have a start and an end.'],
          troubleshooting: [
            { problem: 'The mark is refused.', fix: 'A mark must be a PNG file. Save it as PNG and choose it again.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers, whose roles carry Unit Instance settings.',
        },
        {
          id: 'support-access-setting',
          title: 'Decide whether Vantage support must ask first',
          purpose: 'Control how Vantage support may look inside your Unit Instance to fix a problem.',
          when: 'You set up the Unit Instance, or your command’s policy on outside access changes.',
          needs: ['Your command’s policy.'],
          steps: [
            { text: 'In the Unit Manager console, select **Settings** under Configuration.' },
            { text: 'Under **Vantage access**, leave **Ask a Lead Unit Manager first** on, the recommended setting, or turn it off.' },
            { text: 'The switch takes effect as soon as you turn it. To undo it, turn it back.' },
          ],
          result: 'With it on, support asks and nothing opens until a Lead Unit Manager approves. With it off, support may look at once, read-only, and your Lead Unit Managers are told and can end it.',
          mistakes: ['Turning it off for convenience. Read-only access still shows your units and the work shared with them; keep approval on unless your command decides otherwise.'],
          troubleshooting: [
            { problem: 'The setting cannot be changed.', fix: 'Only a Lead Unit Manager changes it.' },
          ],
          permissions: 'Lead Unit Managers.',
        },
        {
          id: 'config-transfer',
          title: 'Export the configuration, or load it into another Unit Instance',
          purpose: 'Keep a copy of the Unit Instance’s setup, or set up another the same way.',
          when: 'Before a large change, or when a new command adopts your setup.',
          needs: ['For an import, a Vantage configuration file of 2 megabytes or less.'],
          steps: [
            { text: 'In the Unit Manager console, select **Imports and exports** under Data.' },
            { text: 'To export, download **Configuration**: billets, duty types, training requirements, duty scoring versions and settings, as a Vantage data file.' },
            { text: 'To import, choose a configuration file. Read the plan: what it **Adds**, what is **Already here**, what it **Restores** and what it **Skipped**.' },
            { text: 'Select **Apply**.' },
          ],
          result: 'The export downloads and is recorded in the audit trail. An import changes nothing until you apply it, then adds and restores what its plan showed.',
          mistakes: ['Expecting the configuration to carry Marines’ records. It holds setup only; records are exported from a unit in the app, by those whose role allows it.'],
          troubleshooting: [
            { problem: 'Vantage says the file is not a Vantage configuration file.', fix: 'Export it again from **Imports and exports** in the other Unit Instance, and choose that file.' },
          ],
          permissions: 'Lead Unit Managers and Unit Managers.',
        },
      ],
    },
  ],
};
