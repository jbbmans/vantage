import type { AppContext, SessionUser } from '../context.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { now } from '../lib/ids.ts';
import { audit } from './audit.ts';
import { getOrg, orgSettings } from './organizations.ts';
import { recordChanges } from './settingHistory.ts';
import { MODULE_IDS, isModule, moduleLabel, readModuleChoices, type ModuleChoices } from '../../shared/modules.ts';

/**
 * A Unit Instance's modules (ADR-0079): which it offers its people, which it leaves out, and which follow the service. A
 * change replaces its choices whole, as a draft published or a value put back from the history does, through the same
 * check. The service's own choices are runtime settings (server/services/runtimeSettings.ts).
 */

/** Refuses choices a Unit Instance may not keep, saying why, and answers them as they are kept: null follows the service. */
export function checkModuleChoices(value: unknown): ModuleChoices {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest('Say which modules it offers: on or off for each, or left to follow the service.', { fieldErrors: { modules: 'Required.' } });
  }
  for (const [key, choice] of Object.entries(value)) {
    if (!isModule(key)) throw badRequest(`There is no module called ${JSON.stringify(key.slice(0, 40))}.`, { code: 'no_such_module' });
    if (typeof choice !== 'boolean' && choice !== null) throw badRequest(`${moduleLabel(key)} is on, off, or left to follow the service.`, { fieldErrors: { [key]: 'On or off.' } });
  }
  return readModuleChoices(value);
}

/** The Unit Instance's choices, as its Modules page reads them. */
export function orgModules(ctx: AppContext, orgId: string): ModuleChoices {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  return orgSettings(org).modules;
}

/**
 * Puts a Unit Instance's choices in force: kept with its settings, the change in its setting history, and each module
 * that changed named in its audit trail, as on, off, or following the service.
 */
export function setOrgModules(ctx: AppContext, actor: Pick<SessionUser, 'id'>, orgId: string, value: unknown, ip?: string): ModuleChoices {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  const after = checkModuleChoices(value);
  const settings = orgSettings(org);
  const before = settings.modules;
  const changed = MODULE_IDS.filter((id) => before[id] !== after[id]);
  if (!changed.length) return before;
  const said = (choice: boolean | undefined) => (choice === undefined ? 'follows the service' : choice ? 'on' : 'off');
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE organizations SET settings = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...settings, modules: after }), now(), orgId);
    recordChanges(ctx, { scope: 'org', orgId, actorId: actor.id }, ['modules'], { modules: before }, { modules: after });
    audit(ctx, {
      actor_id: actor.id, action: 'unit_modules_updated', entity: 'organization', entity_id: orgId, org_id: orgId,
      detail: changed.map((id) => `${moduleLabel(id)}: ${said(before[id])} → ${said(after[id])}`).join('; '), ip,
    });
  })();
  return after;
}
