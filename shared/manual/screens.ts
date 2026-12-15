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
    caption: 'The sign-in page opens on the notice and consent banner. Nothing else on the page can be used until you select I agree.',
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
    id: 'settings-security', file: 'settings-security.jpg',
    caption: 'Settings, Security: the password, the authenticator app, passkeys and the devices signed in.',
    alt: 'The Security section of Settings with the Password, Authenticator app, Passkeys and Signed-in devices panels.',
  },
];

export const SCREEN_INDEX: ReadonlyMap<string, ManualScreen> = new Map(SCREENS.map((s) => [s.id, s]));
