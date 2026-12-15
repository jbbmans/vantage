/**
 * The sections of Settings, in their order. The page draws its tabs from this list, and the manual's test checks every
 * "Settings → section" the manual names against it (ADR-0082).
 */
export const SETTINGS_SECTIONS: Array<{ value: string; label: string }> = [
  { value: 'profile', label: 'Profile' },
  { value: 'security', label: 'Security' },
  { value: 'activity', label: 'Your activity' },
  { value: 'appearance', label: 'Appearance' },
  { value: 'notifications', label: 'Notifications' },
  { value: 'data', label: 'Your data' },
];
