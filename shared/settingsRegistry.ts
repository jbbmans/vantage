import { LIMITS } from './limits.ts';
import type { OrgPermission, PlatformPermission } from './permissions.ts';
import { ORG_SETTING_LABELS, PLATFORM_SETTING_LABELS, type SettingScope } from './settings.ts';

/**
 * What each setting with a history is (ADR-0074): where it belongs, what it is for, who may change it, and whether an
 * earlier value may be put back from its history. One list for both consoles and the server: a console offers to put a
 * value back only where this says it may, and the server refuses anything else whatever a page sends.
 *
 * No schema library here: the consoles load this at startup.
 */

export type SettingCategory = 'identity' | 'appearance' | 'modules' | 'access' | 'features' | 'ai' | 'work' | 'limits' | 'messages';

/**
 * How an earlier value comes back. `direct`: the person who may change the setting puts it back, as a change of its own.
 * `approval`: a security control, which changes only once a second Vantage Administrator approves the value (ADR-0053),
 * so it is asked for on the Limits page like any other value. `item`: an announcement or a scheduled window, which has a
 * life of its own (posted, edited, withdrawn), or an uploaded mark (ADR-0078), changed by uploading another; never put
 * back from a history, and never drafted.
 */
export type RestoreRule = 'direct' | 'approval' | 'item';

export interface SettingSpec {
  scope: SettingScope;
  /** As the history keeps it: `name`, `claimExpiryHours`, `limits.idleMinutes`. */
  key: string;
  label: string;
  category: SettingCategory;
  /** What it is for, in a sentence a manager can act on. */
  purpose: string;
  /** Who may change it, and so who may put an earlier value back. */
  permission: OrgPermission | PlatformPermission;
  restore: RestoreRule;
}

type Entry = Omit<SettingSpec, 'scope' | 'label'>;

const PLATFORM: Entry[] = [
  { key: 'displayName', category: 'identity', permission: 'platform.settings', restore: 'direct', purpose: 'The service’s name on the sign-in page and in authenticator apps.' },
  { key: 'organizationName', category: 'identity', permission: 'platform.settings', restore: 'direct', purpose: 'Shown in the app’s side bar before a unit is chosen.' },
  { key: 'reportMarking', category: 'identity', permission: 'platform.settings', restore: 'direct', purpose: 'The handling line at the top and foot of every report page and file, in the wording the enterprise approves.' },
  { key: 'selfRegistration', category: 'access', permission: 'platform.settings', restore: 'direct', purpose: 'Whether people may create their own account.' },
  { key: 'selfServiceUnits', category: 'access', permission: 'platform.settings', restore: 'direct', purpose: 'Whether a person may start a Unit Instance without a Vantage Administrator.' },
  { key: 'selfServiceUnitLimit', category: 'access', permission: 'platform.settings', restore: 'direct', purpose: 'How many Unit Instances one person may start.' },
  { key: 'attachmentsEnabled', category: 'features', permission: 'platform.settings', restore: 'direct', purpose: 'Whether files may be attached to entries, comments and messages.' },
  { key: 'maradminsEnabled', category: 'features', permission: 'platform.settings', restore: 'direct', purpose: 'Whether the service reads the MARADMIN feed.' },
  { key: 'aiEnabled', category: 'ai', permission: 'platform.settings', restore: 'direct', purpose: 'Whether drafting help through the AI gateway is offered at all.' },
  { key: 'aiModels', category: 'ai', permission: 'platform.settings', restore: 'direct', purpose: 'The models people may choose for drafting help.' },
  { key: 'aiDefaultModel', category: 'ai', permission: 'platform.settings', restore: 'direct', purpose: 'The model drafting help uses unless a person chooses another.' },
  { key: 'metrics', category: 'work', permission: 'platform.settings', restore: 'direct', purpose: 'The money, value types and categories every outcome is counted in.' },
  { key: 'signInMessage', category: 'messages', permission: 'platform.settings', restore: 'direct', purpose: 'A standing message above the sign-in form: who the service is for, and where to get help.' },
  { key: 'accent', category: 'appearance', permission: 'platform.settings', restore: 'direct', purpose: 'The palette everyone sees where neither they nor their Unit Instance chose one.' },
  { key: 'density', category: 'appearance', permission: 'platform.settings', restore: 'direct', purpose: 'How close together lists and cards sit, where neither the person nor their Unit Instance chose.' },
  { key: 'textSize', category: 'appearance', permission: 'platform.settings', restore: 'direct', purpose: 'The size of the text, where neither the person nor their Unit Instance chose.' },
  { key: 'mark', category: 'appearance', permission: 'platform.settings', restore: 'item', purpose: 'The service’s mark on the sign-in page: a PNG, uploaded again to change it.' },
  { key: 'modulesOff', category: 'modules', permission: 'platform.settings', restore: 'direct', purpose: 'The modules left out for every Unit Instance that follows the service; each Unit Instance may choose its own.' },
  { key: 'menuOrder', category: 'modules', permission: 'platform.settings', restore: 'direct', purpose: 'The order of the menu’s groups, for everyone.' },
  { key: 'todayLayout', category: 'modules', permission: 'platform.settings', restore: 'direct', purpose: 'Today’s panels and their order for everyone who has not arranged their own and whose Unit Instance has not chosen.' },
  { key: 'announcement', category: 'messages', permission: 'platform.settings', restore: 'item', purpose: 'A message to everyone, in the app, both consoles and on the sign-in page, with a start and an end.' },
  { key: 'scheduledMaintenance', category: 'messages', permission: 'platform.maintenance', restore: 'item', purpose: 'Maintenance planned ahead, told to everyone before it starts.' },
  ...LIMITS.map((l): Entry => ({ key: `limits.${l.key}`, category: 'limits', permission: 'platform.settings', restore: l.security ? 'approval' : 'direct', purpose: l.hint })),
];

const ORG: Entry[] = [
  { key: 'name', category: 'identity', permission: 'org.settings', restore: 'direct', purpose: 'The Unit Instance’s name, which is also the name of its top unit.' },
  { key: 'shortName', category: 'identity', permission: 'org.settings', restore: 'direct', purpose: 'The short form shown where the name does not fit.' },
  { key: 'vantageAccess', category: 'access', permission: 'org.owners', restore: 'direct', purpose: 'Whether Vantage support asks a Lead Unit Manager before looking inside the Unit Instance.' },
  { key: 'claimExpiryHours', category: 'work', permission: 'org.config', restore: 'direct', purpose: 'How long a document someone picked up stays theirs without a change before it goes back on the queue.' },
  { key: 'resolveBySecondPerson', category: 'work', permission: 'org.config', restore: 'direct', purpose: 'Whether a verified document is resolved by someone other than the person who verified it.' },
  { key: 'reportPeriod', category: 'work', permission: 'org.config', restore: 'direct', purpose: 'The period reports open on.' },
  { key: 'welcomeMessage', category: 'messages', permission: 'org.settings', restore: 'direct', purpose: 'What the Unit Instance says to its members on Today, until it is changed: where to start, and who to ask.' },
  { key: 'accent', category: 'appearance', permission: 'org.settings', restore: 'direct', purpose: 'The palette its members see where they have not chosen one; blank follows the service’s.' },
  { key: 'density', category: 'appearance', permission: 'org.settings', restore: 'direct', purpose: 'How close together lists and cards sit for its members who have not chosen; blank follows the service’s.' },
  { key: 'textSize', category: 'appearance', permission: 'org.settings', restore: 'direct', purpose: 'The size of the text for its members who have not chosen; blank follows the service’s.' },
  { key: 'mark', category: 'appearance', permission: 'org.settings', restore: 'item', purpose: 'The Unit Instance’s mark beside its name in the app: a PNG, uploaded again to change it.' },
  { key: 'modules', category: 'modules', permission: 'org.settings', restore: 'direct', purpose: 'The modules its people are offered; a module it leaves alone follows the service.' },
  { key: 'todayLayout', category: 'modules', permission: 'org.settings', restore: 'direct', purpose: 'Today’s panels and their order for its people who have not arranged their own; none follows the service’s.' },
  { key: 'announcement', category: 'messages', permission: 'org.settings', restore: 'item', purpose: 'A message to the Unit Instance’s members, in the app and in this console, with a start and an end.' },
];

const LABELS: Record<SettingScope, Record<string, string>> = { platform: PLATFORM_SETTING_LABELS, org: ORG_SETTING_LABELS };
const LIMIT_LABEL = new Map<string, string>(LIMITS.map((l) => [`limits.${l.key}`, l.label]));

const build = (scope: SettingScope, entries: Entry[]): SettingSpec[] =>
  entries.map((e) => ({ ...e, scope, label: (scope === 'platform' && LIMIT_LABEL.get(e.key)) || LABELS[scope][e.key] || e.key }));

export const SETTINGS: readonly SettingSpec[] = [...build('platform', PLATFORM), ...build('org', ORG)];

const BY_KEY = new Map<string, SettingSpec>(SETTINGS.map((s) => [`${s.scope}:${s.key}`, s]));

/** The setting a history row is about, or undefined for one this build no longer has. */
export const settingSpec = (scope: SettingScope, key: string): SettingSpec | undefined => BY_KEY.get(`${scope}:${key}`);

/** Whether a person holding these permissions may put this setting's earlier value back from its history, here and now. */
export function mayRestore(scope: SettingScope, key: string, holds: (permission: SettingSpec['permission']) => boolean): boolean {
  const spec = settingSpec(scope, key);
  return Boolean(spec && spec.restore === 'direct' && holds(spec.permission));
}
