import { limitSpec } from './limits.ts';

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
  reportPeriod: 'Default report period',
  announcement: 'Announcement',
};

/** The platform settings PUT /api/platform/runtime may change, each kept in the history under its own name. */
export const RUNTIME_HISTORY_KEYS = ['displayName', 'organizationName', 'reportMarking', 'selfRegistration', 'selfServiceUnits', 'selfServiceUnitLimit', 'attachmentsEnabled', 'maradminsEnabled', 'aiEnabled', 'aiModels', 'aiDefaultModel', 'metrics'] as const;

export function settingLabel(scope: SettingScope, setting: string): string {
  if (scope === 'platform' && setting.startsWith('limits.')) return limitSpec(setting.slice('limits.'.length))?.label ?? setting;
  return (scope === 'platform' ? PLATFORM_SETTING_LABELS : ORG_SETTING_LABELS)[setting] ?? setting;
}

/** One change as either console shows it. */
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

/** How many changes one page of a history holds. */
export const HISTORY_PAGE = 50;
