import type { PlatformPermission, PlatformRole } from '../shared/permissions.ts';
import type { Db } from './db/index.ts';
import type { AppConfig } from './config.ts';
import type { Mailer } from './services/email.ts';
import type { MetricsConfig } from '../shared/constants.ts';
import type { OrgRow } from './services/organizations.ts';
import type { LimitKey } from '../shared/limits.ts';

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

export interface RuntimeSettings {
  displayName: string;
  organizationName: string;
  selfRegistration: boolean;
  aiEnabled: boolean;
  aiModels: string[];
  aiDefaultModel: string;
  attachmentsEnabled: boolean;
  maradminsEnabled: boolean;
  maintenance: boolean;
  /** Why maintenance is on, who turned it on and what everyone is told (ADR-0011). Null while it is off. */
  maintenanceWindow: MaintenanceWindow | null;
  selfServiceUnits: boolean;
  selfServiceUnitLimit: number;
  metrics: MetricsConfig;
  /**
   * The handling line printed at the top and foot of every report page, and on every report file (ADR-0020). Vantage
   * Administrators set it to what the enterprise approves; Vantage never decides a marking itself.
   */
  reportMarking: string;
  /**
   * Operational limits a Vantage Administrator lowered from the console (ADR-0053), by key. A limit not here follows the
   * deployment's value, which is also every limit's ceiling: read them through limitOf (server/services/limits.ts).
   */
  limits: Partial<Record<LimitKey, number>>;
}

export interface MaintenanceWindow {
  /** For Vantage staff and the audit trail: why the service is closed. */
  reason: string;
  /** For everyone else: what the sign-in page and every refused request say. */
  message: string | null;
  /** When it is expected to end. Informational: maintenance ends only when somebody ends it. */
  until: string | null;
  startedAt: string;
  /** Who closed the service, or for maintenance planned ahead, who scheduled it: the service closed it on their behalf. */
  startedBy: string;
  startedByName: string;
  /** The scheduled maintenance this is, when the service closed itself at its start (ADR-0053). */
  scheduledId?: string | null;
}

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
