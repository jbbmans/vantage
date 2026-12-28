import type { ManualScreen } from './model.ts';

/**
 * The pictures of the application the manual shows (ADR-0082). scripts/manual-screens.ts takes each one from a
 * demonstration instance, so every person, unit and figure in them is invented, and it refuses to finish while any
 * screen here has no way to be taken. The files are JPEG images under public/manual/, which the build copies to
 * dist/manual/: the application shows them from there and the server draws them into the PDF.
 */
export const SCREENS: readonly ManualScreen[] = [
  {
    id: 'sign-in-notice', file: 'sign-in-notice.jpg',
    caption: 'Where your deployment requires it, the sign-in page opens on the notice and consent banner. Nothing else on the page can be used until you select I agree.',
    alt: 'The Vantage sign-in page showing the Notice and consent panel with the I agree button.',
  },
  {
    id: 'sign-in', file: 'sign-in.jpg',
    caption: 'The sign-in form, with the other ways to sign in below the Sign in button.',
    alt: 'The Vantage sign-in form with Username and Password fields, a Sign in button, and Sign in with a passkey below it.',
  },
  {
    id: 'choose-password', file: 'choose-password.jpg',
    caption: 'After you sign in with a temporary password, Vantage stays locked until you choose your own.',
    alt: 'The Choose your own password page with Temporary password, New password and Confirm new password fields.',
  },
  {
    id: 'today-marine', file: 'today-marine.jpg',
    caption: 'Today, the first page after sign-in, for a Marine. The menu is on the left and the top bar runs across the page.',
    alt: 'The Today page for an invented Lance Corporal: the side menu with its groups and the Marine’s name at its foot, the top bar with search, Log activity and the bell, and the page’s panels.',
  },
  {
    id: 'account-menu', file: 'account-menu.jpg',
    caption: 'The account menu, opened from your name at the bottom of the menu.',
    alt: 'The account menu open, listing Your profile, Settings, the theme switch, Keyboard shortcuts, What’s new, Ask for help and Sign out.',
  },
  {
    id: 'notifications', file: 'notifications.jpg',
    caption: 'The notifications panel, opened from the bell in the top bar. With nothing unread, it says so.',
    alt: 'The notifications panel open below the bell, saying You are caught up, with See all at its foot.',
  },
  {
    id: 'shortcuts', file: 'shortcuts.jpg',
    caption: 'The Keyboard shortcuts list, which also turns the single-key shortcuts on or off.',
    alt: 'The Keyboard shortcuts dialog listing the keys for logging activity, search, switching the view and each page.',
  },
  {
    id: 'today-leader', file: 'today-leader.jpg',
    caption: 'Today for a section lead. Leaders see the Personnel and Administration groups in the menu and the figures of the section in view.',
    alt: 'The Today page for an invented Staff Sergeant who leads a section, with the Personnel and Administration groups in the side menu.',
  },
  {
    id: 'view-switcher', file: 'view-switcher.jpg',
    caption: 'The list of views, opened from the unit name at the top of the menu.',
    alt: 'The Views list open at the top of the side menu, showing the units the section lead may view.',
  },
  {
    id: 'search', file: 'search.jpg',
    caption: 'Search and jump, opened with Control and K, or Command and K on a Mac. Matching records come first, then the reference and actions.',
    alt: 'The search palette open with the word reconciled typed, listing a matching entry, a reference entry, and the action to log the words as an activity.',
  },
  {
    id: 'field-guide', file: 'field-guide.jpg',
    caption: 'The Field guide, under Help in the menu: a search, the way to each page, the tutorials and the topics.',
    alt: 'The Field guide page with its search box, the Find your way questions and the list of tutorials.',
  },
  {
    id: 'settings-profile', file: 'settings-profile.jpg',
    caption: 'Settings, Profile: your units, and the Join with a code box.',
    alt: 'The Profile section of Settings showing the Units panel and the Join with a code box with its Continue button.',
  },
  {
    id: 'roles-page', file: 'roles-page.jpg',
    caption: 'Administration, Roles: each role of the unit in view, what it carries, and who holds it.',
    alt: 'The Roles page for an invented section, listing its roles with their permissions, who holds each, and the Add person, Edit and Delete buttons.',
  },
  {
    id: 'role-editor', file: 'role-editor.jpg',
    caption: 'A new role: its name and description, position and colour under a fold, a standard role to start from, and each permission in its group.',
    alt: 'The new role form with the Name and Description fields, Position and colour closed between them, the Start from choices and the permission checkboxes.',
  },
  {
    id: 'tasks', file: 'tasks.jpg',
    caption: 'Work, Tasks: what is in flight and what is due, with the circle that completes each task.',
    alt: 'The Tasks page listing an invented Marine’s open tasks with their priority and due dates.',
  },
  {
    id: 'reference', file: 'reference.jpg',
    caption: 'Work, Reference: the desk reference, opened on its Diagnose tab.',
    alt: 'The Reference page with its tabs and the Diagnose a balance form.',
  },
  {
    id: 'quick-log', file: 'quick-log.jpg',
    caption: 'Log activity: a sentence written the way it would be said, and the fields Vantage read from it.',
    alt: 'The Log activity panel with a typed sentence about reconciling obligations and the Date, Category, Action amount, Transaction value and Result fields filled in from it.',
  },
  {
    id: 'entry', file: 'entry.jpg',
    caption: 'An entry’s page: its details, how it reads as a bullet, its evidence and files, and the buttons that change it.',
    alt: 'An invented activity’s page showing its details, the bullet preview, the Attachments panel, and the Edit, Move to and Delete buttons.',
  },
  {
    id: 'settings-security', file: 'settings-security.jpg',
    caption: 'Settings, Security: the password, the authenticator app, passkeys and the devices signed in.',
    alt: 'The Security section of Settings with the Password, Authenticator app, Passkeys and Signed-in devices panels.',
  },
  {
    id: 'queue', file: 'queue.jpg',
    caption: 'Work, Queue: documents imported from a spreadsheet, with their figures, stage, holder and due date.',
    alt: 'The Queue page listing invented documents imported from a spreadsheet, with the filters above the list.',
  },
  {
    id: 'case', file: 'case.jpg',
    caption: 'A document’s page: its figures, who holds it, and the next step of its procedure.',
    alt: 'An invented document’s page with its figures, its holder, and the Next step panel of the procedure it follows.',
  },
  {
    id: 'case-diagnosis', file: 'case-diagnosis.jpg',
    caption: 'A document’s diagnosis: its headings, its confidence with the reasons, and the next action.',
    alt: 'The Diagnosis panel of an invented document, with its headings, the confidence and its reasons, and the next action.',
  },
  {
    id: 'import-work', file: 'import-work.jpg',
    caption: 'Import work: saying what each column of the spreadsheet holds.',
    alt: 'The Import work from a spreadsheet dialog at its mapping step, with the identifying column chosen and a meaning given to each other column.',
  },
  {
    id: 'analysis', file: 'analysis.jpg',
    caption: 'Evaluations & Reports, Analysis: a record read for a period, with its views and the buttons that export it.',
    alt: 'The Analysis page of an invented Lance Corporal, with the period, evaluation system and view choices, and the analysis below them.',
  },
  {
    id: 'report-library', file: 'report-library.jpg',
    caption: 'Evaluations & Reports, Report library: a report run and shown as it prints.',
    alt: 'The Report library with a report chosen, its choices filled in, and the report shown below with its Print and Download buttons.',
  },
  {
    id: 'unit-dashboard', file: 'unit-dashboard.jpg',
    caption: 'Evaluations & Reports, Unit dashboard: the Documents tab, counting the unit’s documents.',
    alt: 'The Unit dashboard of an invented unit on its Documents tab, with figures and charts of its documents.',
  },
  {
    id: 'narrative', file: 'narrative.jpg',
    caption: 'Evaluations & Reports, Analysis, Narrative: billet accomplishments drafted from the entries, with the choices that shape them.',
    alt: 'The Narrative view of the Analysis page, with the drafted billet accomplishments and the Density, Format and Length choices above them.',
  },
  {
    id: 'report-studio', file: 'report-studio.jpg',
    caption: 'Evaluations & Reports, Write a JEPES or FITREP report: a report’s sections beside the records it cites.',
    alt: 'A written report with its Mission accomplishment section filled in, and the list of cited records beside it.',
  },
  {
    id: 'counseling', file: 'counseling.jpg',
    caption: 'A new counseling for a Marine: the date, type, summary, strengths, areas to improve and goals set.',
    alt: 'The New counseling form for an invented Lance Corporal, filled in, with the Save draft and Share with Marine buttons.',
  },
  {
    id: 'workload', file: 'workload.jpg',
    caption: 'Personnel, Workload: where the unit’s open work stands, how old it is and who holds it.',
    alt: 'The Workload page of an invented unit, with the state and age of its open work and the work waiting on others.',
  },
  {
    id: 'console-overview', file: 'console-overview.jpg',
    caption: 'The Unit Manager console’s Overview: what is waiting, the counts and trends, and the recent activity.',
    alt: 'The Overview page of the Unit Manager console for an invented Unit Instance, with its tiles of counts and its menu of sections.',
  },
  {
    id: 'console-modules', file: 'console-modules.jpg',
    caption: 'The Unit Manager console, Modules: each module on, off, or following what the service chose.',
    alt: 'The Modules page of the Unit Manager console, listing each module with its On, Off and Follow choices.',
  },
  {
    id: 'invitations', file: 'invitations.jpg',
    caption: 'Administration, Invitations: a link for one person, and a join code for a formation.',
    alt: 'The Invitations page with the form to invite one person and the join codes panel beneath it.',
  },
  {
    id: 'demonstration', file: 'demonstration.jpg',
    caption: 'The Vantage Administrator console, Demonstration: the demonstration instance, the people in it, and the form that adds more.',
    alt: 'The Demonstration page of the Vantage Administrator console, with the invented instance, the people added to it and their access dates.',
  },
  {
    id: 'notifications-page', file: 'notifications-page.jpg',
    caption: 'Notifications: the notices for you, and the questions and review requests waiting on your answer.',
    alt: 'The Notifications page of an invented Lance Corporal, with the Notices list and its Unread and All choices, and the Asked of you and You asked panels.',
  },
];

export const SCREEN_INDEX: ReadonlyMap<string, ManualScreen> = new Map(SCREENS.map((s) => [s.id, s]));
