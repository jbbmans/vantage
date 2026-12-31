import { limitSpec, type LimitKey } from './limits.ts';
import type { AccentId, MetricsConfig } from './constants.ts';
import type { Density, TextSize } from './branding.ts';
import type { MenuGroupId, ModuleId } from './modules.ts';
import type { TodayLayout } from './todayLayout.ts';

/**
 * The settings whose changes are kept whole (ADR-0053): what each held before and after, who changed it and when. The
 * service's settings are read in the Vantage Administrator console, a Unit Instance's in its own console. No schema
 * library here: the consoles load this at startup.
 */

export type SettingScope = 'platform' | 'org';

export const PLATFORM_SETTING_LABELS: Record<string, string> = {
  displayName: 'Display name',
  organizationName: 'Organization name',
  reportMarking: 'Report handling line',
  signInMessage: 'Sign-in message',
  accent: 'Palette',
  density: 'Density',
  textSize: 'Text size',
  mark: 'Mark',
  modulesOff: 'Modules',
  menuOrder: 'Menu order',
  todayLayout: 'Today’s layout',
  selfRegistration: 'Self-registration',
  selfServiceUnits: 'Self-service Unit Instances',
  selfServiceUnitLimit: 'Self-service Unit Instances per person',
  attachmentsEnabled: 'File attachments',
  maradminsEnabled: 'MARADMIN feed',
  aiEnabled: 'AI assistance',
  aiModels: 'AI models offered',
  aiDefaultModel: 'Default AI model',
  metrics: 'Metrics',
  announcement: 'Announcement',
  scheduledMaintenance: 'Scheduled maintenance',
};

export const ORG_SETTING_LABELS: Record<string, string> = {
  name: 'Name',
  shortName: 'Short name',
  vantageAccess: 'Vantage access',
  claimExpiryHours: 'How long a claim holds',
  resolveBySecondPerson: 'Who resolves a verified document',
  reportPeriod: 'Default report period',
  welcomeMessage: 'Welcome message',
  accent: 'Palette',
  density: 'Density',
  textSize: 'Text size',
  mark: 'Mark',
  modules: 'Modules',
  todayLayout: 'Today’s layout',
  announcement: 'Announcement',
};

/** The platform settings PUT /api/platform/runtime may change, each kept in the history under its own name. */
export const RUNTIME_HISTORY_KEYS = ['displayName', 'organizationName', 'reportMarking', 'signInMessage', 'accent', 'density', 'textSize', 'modulesOff', 'menuOrder', 'todayLayout', 'selfRegistration', 'selfServiceUnits', 'selfServiceUnitLimit', 'attachmentsEnabled', 'maradminsEnabled', 'aiEnabled', 'aiModels', 'aiDefaultModel', 'metrics'] as const;

export function settingLabel(scope: SettingScope, setting: string): string {
  if (scope === 'platform' && setting.startsWith('limits.')) return limitSpec(setting.slice('limits.'.length))?.label ?? setting;
  return (scope === 'platform' ? PLATFORM_SETTING_LABELS : ORG_SETTING_LABELS)[setting] ?? setting;
}

export interface SettingChange {
  id: number;
  setting: string;
  label: string;
  /** The announcement or scheduled maintenance it is about. */
  itemId: string | null;
  before: unknown;
  after: unknown;
  /** Null when the service made it (a scheduled start) or carried it over from an older build. */
  actor: string | null;
  approvedBy: string | null;
  at: string;
}

export interface SettingHistoryPage { changes: SettingChange[]; next: number | null }

/** A setting put back to what it held before one change in its history (ADR-0074): what it holds now. */
export interface SettingRestored { setting: string; label: string; value: unknown }

/**
 * A change to a setting drafted in a console and not yet in force (ADR-0075). One per setting per Unit Instance, and
 * one per setting for the service. Publishing puts every draft in force at once, through the same checks as a typed
 * value; a draft whose setting changed since it was made is refused until it is drafted again or discarded.
 */
export interface SettingDraft {
  setting: string;
  label: string;
  /** What the setting holds once published. */
  value: unknown;
  /** What it held when the draft was made. */
  base: unknown;
  /** What it holds now. */
  current: unknown;
  /** The setting changed since the draft was made, so publishing refuses it. */
  stale: boolean;
  /** Whether the reader may publish or discard it: the setting's own permission. */
  mayChange: boolean;
  /** Marks this draft as it was read. Sent back to discard it, so a draft someone made in its place since is not discarded unseen. */
  version: string;
  draftedBy: string | null;
  draftedAt: string;
}

export interface SettingDrafts {
  drafts: SettingDraft[];
  /** Marks the list as it was read. Sent back to publish or discard it, so a draft made, changed or discarded since is never published or discarded unseen. */
  seen: string;
}

/** The drafts published together, as each setting now holds them. */
export interface SettingsPublished { published: SettingRestored[] }

/** How many changes one page of a history holds. */
export const HISTORY_PAGE = 50;

/** The service's settings Vantage Administrators change from the console, kept in the database and read on every request. */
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
  /** A standing message on the sign-in page, above the form, in plain text: who the service is for, where to get help. Blank shows none. */
  signInMessage: string;
  /** The service's brand (ADR-0078): what everyone sees where neither they nor their Unit Instance chose; null follows Vantage's own. */
  accent: AccentId | null;
  density: Density | null;
  textSize: TextSize | null;
  /** The modules left out for every Unit Instance that follows the service (ADR-0079); a Unit Instance may choose its own. */
  modulesOff: ModuleId[];
  /** The order of the menu's groups for everyone, or null for Vantage's own (ADR-0079). */
  menuOrder: MenuGroupId[] | null;
  /** Today's panels for everyone who has not arranged their own and whose Unit Instance has not chosen (ADR-0080); null for Vantage's. */
  todayLayout: TodayLayout | null;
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
