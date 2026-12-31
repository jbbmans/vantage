import type { AppContext, SessionUser } from '../context.ts';
import { audit } from './audit.ts';
import { checkValue } from './limits.ts';
import { checkRuntimePatch } from './runtimeSettings.ts';
import { applyOrgSetting, applyPlatformSetting, currentOrgValue, currentPlatformValue } from './settingRestore.ts';
import { checkUnitSettingsPatch } from './unitConfig.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { checkWelcomeMessage } from './welcomeMessages.ts';
import { checkBrandValue } from './branding.ts';
import { checkModuleChoices } from './modules.ts';
import { checkTodayLayout } from './todayLayout.ts';
import { now } from '../lib/ids.ts';
import { parseJson } from '../lib/json.ts';
import { sha256 } from '../lib/crypto.ts';
import { settingSpec, type SettingSpec } from '../../shared/settingsRegistry.ts';
import type { SettingDraft, SettingDrafts, SettingScope, SettingsPublished } from '../../shared/settings.ts';
import type { LimitKey } from '../../shared/limits.ts';
import { setCurrencySymbol, type PeriodKey } from '../../shared/metrics.ts';

/**
 * A setting's change drafted in a console and put in force later (ADR-0075). A draft is checked as a typed value is when
 * it is made, so a value no setting may hold is refused at once, and checked again when it is published. Publishing puts
 * every draft of the Unit Instance, or of the service, in force together, each through the path a typed value takes, with
 * its history and its audit entry; if one is refused, none is. A draft whose setting changed since it was made is refused
 * at publish, so nobody publishes over a change they never saw. A console sends back what it read (`seen`), and a
 * publish or a discard is refused when a draft was made, changed or discarded since, so nobody publishes or discards
 * a draft they never saw either. Who may draft, publish or discard a setting is the
 * setting's own permission, as the registry says (ADR-0074). Security controls, which a second Vantage Administrator
 * approves, and announcements and windows, which are posted where they are kept, are never drafted.
 */

type Holds = (permission: SettingSpec['permission']) => boolean;

interface DraftRow { id: number; setting: string; value: string; base_value: string; drafted_at: string; drafted_by: string | null }

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const orgParam = (scope: SettingScope, orgId: string | null) => (scope === 'org' ? orgId : null);
/** A Unit Instance's drafts, or the service's: `?` is the Unit Instance, or null for the service. */
const inScope = (scope: SettingScope, column = '') =>
  (scope === 'org' ? `${column}scope = 'org' AND ${column}org_id = ?` : `${column}scope = 'platform' AND ${column}org_id IS NULL AND ? IS NULL`);

/** The setting, once the registry says it is drafted at all and the reader's role covers changing it. */
function draftable(scope: SettingScope, setting: string, holds: Holds): SettingSpec {
  const spec = settingSpec(scope, setting);
  if (!spec) throw notFound('There is no such setting.');
  if (spec.restore === 'item') {
    throw conflict('That is changed where it is kept, not drafted: an announcement or a window where it is posted, a mark where it is uploaded.', 'not_draftable');
  }
  if (!holds(spec.permission)) throw forbidden(`Your role does not cover changing ${spec.label.toLowerCase()}.`, scope === 'org' ? 'org_permission' : 'not_staff');
  if (spec.restore === 'approval') {
    throw new HttpError(403, `${spec.label} is a security control, so a second Vantage Administrator approves its value first. Ask for it on the Limits page, saying why.`, 'approval_required');
  }
  return spec;
}

/** Marks one draft as it was read. A draft made again in its place, by anyone and with any value, is another. */
const versionOf = (row: DraftRow) => sha256(JSON.stringify([row.id, row.setting, row.drafted_at, row.value])).slice(0, 16);
/** Marks a list of drafts as it was read. */
const seenOf = (rows: DraftRow[]) => sha256(rows.map(versionOf).join('.')).slice(0, 16);
const liveRows = (scope: SettingScope, rows: DraftRow[]) => rows.filter((row) => settingSpec(scope, row.setting)?.restore === 'direct');
/** What a caller says it read, from a request: its mark, nothing when it sent none, and no mark at all when it sent anything else. */
export const seenFrom = (sent: unknown): string | undefined => (sent === undefined ? undefined : typeof sent === 'string' ? sent.slice(0, 64) : '');
const changedSince = (then: string) =>
  conflict(`The drafts changed since you read them: someone drafted, changed or discarded one. They are shown again as they are now. Look at them, then ${then}.`, 'drafts_changed');

const currentOf = (ctx: AppContext, scope: SettingScope, orgId: string | null, setting: string) =>
  (scope === 'org' ? currentOrgValue(ctx, orgId!, setting) : currentPlatformValue(ctx, setting));

/** Refuses a value the setting may not hold, as a typed one is refused, and answers it as it would be kept. Writes nothing. */
function checked(ctx: AppContext, scope: SettingScope, setting: string, value: unknown): unknown {
  if (value === undefined) throw badRequest('Say what the setting should hold.', { fieldErrors: { value: 'Required.' } });
  if (scope === 'platform') {
    if (setting.startsWith('limits.')) {
      if (value !== null && typeof value !== 'number') throw badRequest('A limit is a whole number, or the deployment’s own value.', { fieldErrors: { value: 'A whole number.' } });
      checkValue(ctx, setting.slice('limits.'.length) as LimitKey, value as number | null);
      return value;
    }
    const patch = checkRuntimePatch(ctx, { [setting]: value }) as Record<string, unknown>;
    if (patch[setting] === undefined) throw badRequest('That is not a value this setting holds.', { fieldErrors: { value: 'Not a value it holds.' } });
    return patch[setting];
  }
  switch (setting) {
    case 'name': {
      const name = typeof value === 'string' ? value.trim() : '';
      if (!name || name.length > 120) throw badRequest('A Unit Instance needs a name under 120 characters.', { fieldErrors: { value: 'Required.' } });
      return name;
    }
    case 'shortName': {
      if (value === null) return null;
      if (typeof value !== 'string' || value.trim().length > 40) throw badRequest('A short name is 40 characters at most.', { fieldErrors: { value: '40 characters at most.' } });
      return value.trim() || null;
    }
    case 'vantageAccess':
      if (value !== 'approval' && value !== 'notify') throw badRequest('Vantage access is approval or notify.', { fieldErrors: { value: 'Approval or notify.' } });
      return value;
    case 'claimExpiryHours': checkUnitSettingsPatch({ work: { claimExpiryHours: value as number } }); return value;
    case 'resolveBySecondPerson': checkUnitSettingsPatch({ work: { resolveBySecondPerson: value as boolean } }); return value;
    case 'reportPeriod': checkUnitSettingsPatch({ reports: { defaultPeriod: value as PeriodKey } }); return value;
    case 'welcomeMessage': return checkWelcomeMessage(value);
    case 'accent': case 'density': case 'textSize': return checkBrandValue(setting, value);
    case 'modules': return checkModuleChoices(value);
    case 'todayLayout': return checkTodayLayout(value);
    default: throw conflict('That setting is not drafted.', 'not_draftable');
  }
}

function rowsOf(ctx: AppContext, scope: SettingScope, orgId: string | null): DraftRow[] {
  return ctx.db.prepare(`SELECT d.id, d.setting, d.value, d.base_value, d.drafted_at, NULLIF(TRIM(u.first_name || ' ' || u.last_name), '') AS drafted_by
      FROM setting_drafts d LEFT JOIN users u ON u.id = d.drafted_by WHERE ${inScope(scope, 'd.')} ORDER BY d.id`)
    .all(orgParam(scope, orgId)) as DraftRow[];
}

/** The drafts waiting in a Unit Instance's console, or in the service's, oldest first, each beside what its setting holds now. */
export function listDrafts(ctx: AppContext, scope: SettingScope, orgId: string | null, holds: Holds): SettingDrafts {
  const drafts: SettingDraft[] = [];
  // A setting a later build no longer drafts is left out, and publishing removes it.
  const rows = liveRows(scope, rowsOf(ctx, scope, orgId));
  for (const row of rows) {
    const spec = settingSpec(scope, row.setting)!;
    const base = parseJson<unknown>(row.base_value, null);
    const current = currentOf(ctx, scope, orgId, row.setting);
    drafts.push({
      setting: row.setting, label: spec.label, value: parseJson<unknown>(row.value, null), base, current, stale: !same(base, current),
      mayChange: holds(spec.permission), version: versionOf(row), draftedBy: row.drafted_by, draftedAt: row.drafted_at,
    });
  }
  return { drafts, seen: seenOf(rows) };
}

/** Drafts a value for a setting, in place of any draft it had: checked now, in force once published. */
export function putDraft(ctx: AppContext, actor: SessionUser, scope: SettingScope, orgId: string | null, setting: string, value: unknown, holds: Holds, ip?: string): SettingDraft {
  const spec = draftable(scope, setting, holds);
  const kept = checked(ctx, scope, setting, value);
  const current = currentOf(ctx, scope, orgId, setting);
  if (same(current, kept)) throw conflict(`${spec.label} already holds that value, so there is nothing to draft.`, 'already_current');
  ctx.db.transaction(() => {
    ctx.db.prepare(`DELETE FROM setting_drafts WHERE ${inScope(scope)} AND setting = ?`).run(orgParam(scope, orgId), setting);
    ctx.db.prepare('INSERT INTO setting_drafts (scope, org_id, setting, value, base_value, drafted_by, drafted_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(scope, orgParam(scope, orgId), setting, JSON.stringify(kept ?? null), JSON.stringify(current ?? null), actor.id, now());
    const detail = `${spec.label}: drafted, not yet in force`;
    if (scope === 'org') audit(ctx, { actor_id: actor.id, action: 'instance_setting_drafted', entity: 'organization', entity_id: orgId, org_id: orgId, detail, ip });
    else audit(ctx, { actor_id: actor.id, action: 'setting_drafted', category: 'enterprise', entity: 'platform', entity_id: setting, detail, ip });
  })();
  return listDrafts(ctx, scope, orgId, holds).drafts.find((d) => d.setting === setting)!;
}

/**
 * Discards one setting's draft, or every draft the reader's role covers when no setting is named. With `seen`, the draft's
 * mark or the list's as the caller read it, nothing is discarded once a draft was made, changed or discarded since.
 */
export function discardDrafts(ctx: AppContext, actor: SessionUser, scope: SettingScope, orgId: string | null, setting: string | null, holds: Holds, ip?: string, seen?: string): { discarded: number } {
  const all = rowsOf(ctx, scope, orgId);
  const rows = all.filter((row) => setting === null || row.setting === setting);
  if (setting !== null && !rows.length) throw conflict('That setting has no draft.', 'no_draft');
  if (seen !== undefined && seen !== (setting === null ? seenOf(liveRows(scope, all)) : versionOf(rows[0]))) throw changedSince('discard');
  const labels: string[] = [];
  const ids: number[] = [];
  for (const row of rows) {
    const spec = settingSpec(scope, row.setting);
    if (spec && !holds(spec.permission)) {
      if (setting !== null) throw forbidden(`Your role does not cover changing ${spec.label.toLowerCase()}.`, scope === 'org' ? 'org_permission' : 'not_staff');
      continue;
    }
    ids.push(row.id);
    labels.push(spec?.label ?? row.setting);
  }
  if (!ids.length) return { discarded: 0 };
  ctx.db.transaction(() => {
    const remove = ctx.db.prepare('DELETE FROM setting_drafts WHERE id = ?');
    for (const id of ids) remove.run(id);
    const detail = `Discarded the draft of ${labels.join(', ')}`;
    if (scope === 'org') audit(ctx, { actor_id: actor.id, action: 'instance_setting_draft_discarded', entity: 'organization', entity_id: orgId, org_id: orgId, detail, ip });
    else audit(ctx, { actor_id: actor.id, action: 'setting_draft_discarded', category: 'enterprise', entity: 'platform', entity_id: setting, detail, ip });
  })();
  return { discarded: ids.length };
}

/**
 * Puts every draft in force together, oldest first, each through the path a typed value takes, then removes them. Refused
 * whole if the reader's role does not cover one of them, if one's setting changed since it was drafted, if one is no
 * longer a value its setting may hold, or, with `seen`, if the drafts are not the ones the caller read.
 */
export function publishDrafts(ctx: AppContext, actor: SessionUser, scope: SettingScope, orgId: string | null, holds: Holds, ip?: string, seen?: string): SettingsPublished {
  const rows = rowsOf(ctx, scope, orgId);
  const live = rows.flatMap((row) => {
    const spec = settingSpec(scope, row.setting);
    return spec && spec.restore === 'direct' ? [{ row, spec }] : [];
  });
  if (!live.length) throw conflict('There is nothing drafted to publish.', 'nothing_drafted');
  if (seen !== undefined && seen !== seenOf(live.map(({ row }) => row))) throw changedSince('publish');
  const barred = live.filter(({ spec }) => !holds(spec.permission)).map(({ spec }) => spec.label.toLowerCase());
  if (barred.length) throw forbidden(`Your role does not cover changing ${barred.join(', ')}. Someone whose role does publishes these drafts.`, scope === 'org' ? 'org_permission' : 'not_staff');
  const stale = live.filter(({ row }) => !same(parseJson<unknown>(row.base_value, null), currentOf(ctx, scope, orgId, row.setting))).map(({ spec }) => spec.label);
  if (stale.length) {
    throw conflict(`${stale.join(', ')} changed since ${stale.length === 1 ? 'it was' : 'they were'} drafted. Discard or draft ${stale.length === 1 ? 'it' : 'them'} again, then publish.`, 'draft_stale');
  }
  const published = live.map(({ row, spec }) => ({ setting: row.setting, label: spec.label, value: parseJson<unknown>(row.value, null) }));
  // The settings in memory follow the database: if anything in the transaction fails, they are put back as they were.
  const previous = scope === 'platform' ? structuredClone(ctx.runtime) : null;
  try {
    ctx.db.transaction(() => {
      for (const p of published) {
        if (scope === 'org') applyOrgSetting(ctx, actor, orgId!, p.setting, p.value, p.label, ip);
        else applyPlatformSetting(ctx, actor, p.setting, p.value, p.label, ip);
      }
      const remove = ctx.db.prepare('DELETE FROM setting_drafts WHERE id = ?');
      for (const { id } of rows) remove.run(id);
      const detail = `Published ${published.length === 1 ? 'one drafted change' : `${published.length} drafted changes`}: ${published.map((p) => p.label).join(', ')}`;
      if (scope === 'org') audit(ctx, { actor_id: actor.id, action: 'instance_settings_published', entity: 'organization', entity_id: orgId, org_id: orgId, detail, ip });
      else audit(ctx, { actor_id: actor.id, action: 'settings_published', category: 'enterprise', entity: 'platform', entity_id: published.map((p) => p.setting).join(','), detail, ip });
    })();
  } catch (error) {
    if (previous) {
      Object.assign(ctx.runtime, previous);
      setCurrencySymbol(ctx.runtime.metrics.currency_symbol);
    }
    throw error;
  }
  return { published: published.map((p) => ({ ...p, value: currentOf(ctx, scope, orgId, p.setting) })) };
}
