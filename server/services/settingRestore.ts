import type { AppContext, SessionUser } from '../context.ts';
import { audit } from './audit.ts';
import { setLimit } from './limits.ts';
import { getOrg, orgSettings, updateOrganization } from './organizations.ts';
import { updateRuntime } from './runtimeSettings.ts';
import { unitSettingsOf, updateUnitSettings } from './unitConfig.ts';
import { setWelcomeMessage, welcomeMessageOf } from './welcomeMessages.ts';
import { setOrgBrand } from './branding.ts';
import { setOrgModules } from './modules.ts';
import { setOrgTodayLayout } from './todayLayout.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { parseJson } from '../lib/json.ts';
import { settingSpec, type SettingSpec } from '../../shared/settingsRegistry.ts';
import type { SettingRestored, SettingScope } from '../../shared/settings.ts';
import type { LimitKey } from '../../shared/limits.ts';
import { setCurrencySymbol, type PeriodKey } from '../../shared/metrics.ts';

/**
 * Putting back the value a setting held before one change in its history (ADR-0074). The value comes back as a change of
 * its own, through the same path a typed value takes: checked against today's rules, kept in the history beside the audit
 * entry, and followed by whatever follows a typed change (the top unit renamed, open sessions shortened). The trail adds
 * which change it put back. What the registry says may not come back (an announcement, a scheduled window, a security
 * control without its second approval) is refused here, whatever a page sends.
 */

interface ChangeRow { id: number; setting: string; item_id: string | null; before_value: string; at: string }

type Holds = (permission: SettingSpec['permission']) => boolean;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const day = (iso: string) => iso.slice(0, 10);

function changeOf(ctx: AppContext, scope: SettingScope, orgId: string | null, changeId: number): ChangeRow {
  const row = ctx.db.prepare(`SELECT id, setting, item_id, before_value, at FROM setting_changes
      WHERE id = ? AND scope = ? AND ${scope === 'org' ? 'org_id = ?' : 'org_id IS NULL AND ? IS NULL'}`)
    .get(changeId, scope, scope === 'org' ? orgId : null) as ChangeRow | undefined;
  // Another Unit Instance's change, or the service's seen from a Unit Instance, is not in this history at all.
  if (!row) throw notFound('No such change in this history.');
  return row;
}

/** The setting and the value to put back, once the registry and the caller's role allow it. */
function plan(ctx: AppContext, scope: SettingScope, orgId: string | null, changeId: number, holds: Holds) {
  const row = changeOf(ctx, scope, orgId, changeId);
  const spec = settingSpec(scope, row.setting);
  if (!spec || spec.restore === 'item' || row.item_id) {
    throw conflict('An announcement or a scheduled window is edited or withdrawn where it is kept, not put back from a history.', 'not_restorable');
  }
  if (!holds(spec.permission)) throw forbidden(`Your role does not cover changing ${spec.label.toLowerCase()}.`, scope === 'org' ? 'org_permission' : 'not_staff');
  if (spec.restore === 'approval') {
    throw new HttpError(403, `${spec.label} is a security control, so a second Vantage Administrator approves its value first. Ask for this value on the Limits page, saying why.`, 'approval_required', { setting: row.setting });
  }
  return { row, spec, value: parseJson<unknown>(row.before_value, null) };
}

const unfit = (label: string) => badRequest(`The value ${label.toLowerCase()} held then is not one it can hold now.`, { code: 'not_restorable' });
const text = (value: unknown, label: string) => {
  if (typeof value !== 'string') throw unfit(label);
  return value;
};

/** What a Unit Instance's setting holds now, as its history keeps it. */
export function currentOrgValue(ctx: AppContext, orgId: string, setting: string): unknown {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  const unit = unitSettingsOf(ctx, orgId);
  const values: Record<string, unknown> = {
    name: org.name, shortName: org.short_name, vantageAccess: orgSettings(org).vantageAccess,
    claimExpiryHours: unit.work.claimExpiryHours, resolveBySecondPerson: unit.work.resolveBySecondPerson, reportPeriod: unit.reports.defaultPeriod,
    welcomeMessage: welcomeMessageOf(ctx, orgId),
    ...orgSettings(org).brand,
    modules: orgSettings(org).modules,
    todayLayout: orgSettings(org).todayLayout,
  };
  return values[setting];
}

/**
 * Puts a value in force in a Unit Instance's setting through the path a typed value takes, with its checks, its history
 * and its audit entry: a value put back from the history (ADR-0074), or a draft published (ADR-0075).
 */
export function applyOrgSetting(ctx: AppContext, actor: SessionUser, orgId: string, setting: string, value: unknown, label: string, ip?: string) {
  switch (setting) {
    case 'name': updateOrganization(ctx, actor, orgId, { name: text(value, label) }, ip); return;
    case 'shortName': updateOrganization(ctx, actor, orgId, { short_name: value === null ? null : text(value, label) }, ip); return;
    case 'vantageAccess': updateOrganization(ctx, actor, orgId, { settings: { vantageAccess: text(value, label) as 'approval' | 'notify' } }, ip); return;
    case 'claimExpiryHours': updateUnitSettings(ctx, actor, orgId, { work: { claimExpiryHours: value as number } }, ip); return;
    case 'resolveBySecondPerson': updateUnitSettings(ctx, actor, orgId, { work: { resolveBySecondPerson: value as boolean } }, ip); return;
    case 'reportPeriod': updateUnitSettings(ctx, actor, orgId, { reports: { defaultPeriod: text(value, label) as PeriodKey } }, ip); return;
    // Blank is a value of its own here: no welcome message.
    case 'welcomeMessage': setWelcomeMessage(ctx, actor, orgId, typeof value === 'string' ? value : text(value, label), ip); return;
    case 'accent': case 'density': case 'textSize': setOrgBrand(ctx, actor, orgId, { [setting]: value }, ip); return;
    case 'modules': setOrgModules(ctx, actor, orgId, value, ip); return;
    case 'todayLayout': setOrgTodayLayout(ctx, actor, orgId, value, ip); return;
    default: throw conflict('That setting is not put back from its history.', 'not_restorable');
  }
}

/** Puts a Unit Instance's setting back to what it held before one change in its history. */
export function restoreOrgSetting(ctx: AppContext, actor: SessionUser, orgId: string, changeId: number, holds: Holds, ip?: string): SettingRestored {
  const { row, spec, value } = plan(ctx, 'org', orgId, changeId, holds);
  if (same(currentOrgValue(ctx, orgId, row.setting), value)) throw conflict(`${spec.label} already holds that value.`, 'already_current');
  // The change, its history row and both audit entries commit together.
  ctx.db.transaction(() => {
    applyOrgSetting(ctx, actor, orgId, row.setting, value, spec.label, ip);
    audit(ctx, {
      actor_id: actor.id, action: 'instance_setting_restored', entity: 'organization', entity_id: orgId, org_id: orgId,
      detail: `${spec.label}: put back the value it held before the change of ${day(row.at)} (change ${row.id})`, ip,
    });
  })();
  return { setting: row.setting, label: spec.label, value };
}

const limitOf = (setting: string) => (setting.startsWith('limits.') ? setting.slice('limits.'.length) as LimitKey : null);

/** What one of the service's settings holds now: a limit the console set, or null for the deployment's own value. */
export function currentPlatformValue(ctx: AppContext, setting: string): unknown {
  const limit = limitOf(setting);
  return limit ? ctx.runtime.limits?.[limit] ?? null : (ctx.runtime as unknown as Record<string, unknown>)[setting];
}

/**
 * Puts a value in force in one of the service's settings through the path a typed value takes: a value put back from
 * the history (ADR-0074), or a draft published (ADR-0075). The caller keeps the settings in memory in step with a
 * transaction that fails.
 */
export function applyPlatformSetting(ctx: AppContext, actor: SessionUser, setting: string, value: unknown, label: string, ip?: string) {
  const limit = limitOf(setting);
  if (limit && value !== null && typeof value !== 'number') throw unfit(label);
  if (limit) setLimit(ctx, actor, limit, value as number | null, null, ip);
  else updateRuntime(ctx, actor, { [setting]: value }, ip);
}

/** Puts one of the service's settings back to what it held before one change in its history. */
export function restorePlatformSetting(ctx: AppContext, actor: SessionUser, changeId: number, holds: Holds, ip?: string): SettingRestored {
  const { row, spec, value } = plan(ctx, 'platform', null, changeId, holds);
  if (same(currentPlatformValue(ctx, row.setting), value)) throw conflict(`${spec.label} already holds that value.`, 'already_current');
  // The settings in memory follow the database: if anything in the transaction fails, they are put back as they were.
  const previous = structuredClone(ctx.runtime);
  try {
    ctx.db.transaction(() => {
      applyPlatformSetting(ctx, actor, row.setting, value, spec.label, ip);
      audit(ctx, {
        actor_id: actor.id, action: 'setting_restored', category: 'enterprise', entity: 'platform', entity_id: row.setting,
        detail: `${spec.label}: put back the value it held before the change of ${day(row.at)} (change ${row.id})`, ip,
      });
    })();
  } catch (error) {
    Object.assign(ctx.runtime, previous);
    setCurrencySymbol(ctx.runtime.metrics.currency_symbol);
    throw error;
  }
  return { setting: row.setting, label: spec.label, value };
}
