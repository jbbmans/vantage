import type { SignedInAccount } from '../shared/api/me.ts';
import type { Db } from './db/index.ts';
import type { AppConfig } from './config.ts';
import type { Mailer } from './services/email.ts';
import type { OrgRow } from './services/organizations.ts';
import type { MaintenanceWindow, RuntimeSettings } from '../shared/settings.ts';

export interface AppContext {
  db: Db;
  config: AppConfig;
  /** The key under which the audit chain and case seals are computed. Kept in the database, sealed with VANTAGE_SECRET. */
  chainKey: string;
  mailer: Mailer;
  /** Mutable runtime settings edited by operators and persisted in meta. */
  runtime: RuntimeSettings;
  saveRuntime: () => void;
}

export type { MaintenanceWindow, RuntimeSettings };

export interface SessionUser extends SignedInAccount {
  prefs: string;
  /**
   * The zone the page that sent this request is in (x-vantage-zone), for the days of a person who saved none (zoneOf).
   * The device's, not the account's: it is never stored and never sent back.
   */
  deviceZone?: string;
}

/** A person as notices and histories name them: first and last name, or the username when both are blank. */
export const whoActs = (user: Pick<SessionUser, 'first_name' | 'last_name' | 'username'>) => `${user.first_name} ${user.last_name}`.trim() || user.username;

declare module 'express-serve-static-core' {
  interface Request {
    ctx: AppContext;
    user: SessionUser;
    sessionId: string;
    sessionRow: { id: string; sudo_until: string | null; method: string; expires_at?: string };
    /** The organization an owner-console route names, once the caller's organization role there is checked. */
    org?: OrgRow;
  }
}
