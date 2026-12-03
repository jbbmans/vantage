import type { PlatformPermission, PlatformRole } from '../shared/permissions.ts';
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

export interface SessionUser {
  id: string; username: string; email: string | null; first_name: string; last_name: string; middle_initial: string | null;
  rank_id: string | null; mos: string | null; eas: string | null; active: number; must_change_password: number;
  totp_enabled: number; prefs: string; last_login_at: string | null; created_at: string; updated_at: string;
  /** Vantage staff roles (ADR-0006). They run the service and confer nothing inside an organization. */
  platform: PlatformRole[];
  platformPermissions: PlatformPermission[];
  /** The person's own timezone, when they set one. */
  timezone?: string | null;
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
