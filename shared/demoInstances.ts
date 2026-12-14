/**
 * Demonstration instances (ADR-0076): a Unit Instance of invented people, work and records, and the ordinary accounts a
 * Vantage Administrator adds to it, each until a date. Shared by the server and the Vantage Administrator console.
 */

/** What a person added to a demonstration instance may do there. */
export type DemoAccess = 'manager_and_leader' | 'manager' | 'leader' | 'member';

export const DEMO_ACCESS: ReadonlyArray<{ value: DemoAccess; label: string; hint: string }> = [
  { value: 'manager_and_leader', label: 'Lead Unit Manager and unit leader', hint: 'Runs its Unit Manager console, and sees the unit’s work and records as its leader.' },
  { value: 'manager', label: 'Lead Unit Manager', hint: 'Runs its Unit Manager console.' },
  { value: 'leader', label: 'Unit leader', hint: 'Sees the unit’s work and records as its leader.' },
  { value: 'member', label: 'Member', hint: 'Works the queue and keeps a record of their own, as a Marine of the unit.' },
];

/** How long access lasts unless the administrator says otherwise, and the longest it may. */
export const DEMO_DEFAULT_DAYS = 30;
export const DEMO_MAX_DAYS = 365;
/** How many people one form adds at once. */
export const DEMO_MAX_PEOPLE = 25;

export interface DemoPersonInput { rank?: string | null; first_name: string; last_name: string; email: string }

export interface DemoPerson {
  userId: string;
  name: string;
  username: string;
  email: string | null;
  access: DemoAccess;
  until: string | null;
  addedAt: string;
  addedBy: string | null;
  lastSignIn: string | null;
}

export interface DemoInstance {
  orgId: string;
  name: string;
  createdAt: string;
  createdBy: string | null;
  /** The people added to see it, whose access has not ended. */
  people: DemoPerson[];
  /** How many invented people its data was made with. */
  invented: number;
}

export interface DemoInstances { instances: DemoInstance[] }

export interface DemoPeopleAdded {
  /** Each person, with the temporary password of an account made now: shown this once, and changed at first sign-in. */
  added: Array<{ userId: string; name: string; username: string; existed: boolean; password: string | null }>;
  instance: DemoInstance;
}

export interface DemoActivity {
  orgId: string;
  /** The last 14 days, oldest first: actions taken in the instance and sign-ins of the people added to it. Counts only. */
  days: Array<{ day: string; actions: number; signIns: number }>;
}
