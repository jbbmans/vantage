import type { AppContext, SessionUser } from '../context.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { now } from '../lib/ids.ts';
import { audit } from './audit.ts';
import { getOrg, orgSettings } from './organizations.ts';
import { recordChanges } from './settingHistory.ts';
import { DEFAULT_TODAY_LAYOUT, TODAY_PANELS, isTodayPanel, readTodayLayout, sameLayout, type TodayLayout, type TodayPanelId } from '../../shared/todayLayout.ts';

/**
 * A Unit Instance's layout of Today (ADR-0080): the panels its people see where they have not arranged their own, or
 * null to follow the service's. A change replaces it whole, as a draft published or a value put back from the history
 * does, through the same check. The service's own layout is a runtime setting (server/services/runtimeSettings.ts).
 */

/** Refuses a layout a Unit Instance may not keep, saying why, and answers it as it is kept: null follows the service. */
export function checkTodayLayout(value: unknown): TodayLayout | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest('Say which of Today’s panels are hidden and their order, or none to follow the service.', { fieldErrors: { layout: 'Required.' } });
  }
  const { hidden, order, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) throw badRequest('A layout is the panels hidden and their order, and nothing else.', { code: 'layout_shape' });
  for (const list of [hidden, order]) {
    if (!Array.isArray(list) || list.length > TODAY_PANELS.length * 2) throw badRequest('Each part of a layout is a list of Today’s panels.', { code: 'layout_shape' });
    const stranger = list.find((id) => !isTodayPanel(id));
    if (stranger !== undefined) throw badRequest(`Today has no panel called ${JSON.stringify(String(stranger).slice(0, 40))}.`, { code: 'no_such_panel' });
  }
  return readTodayLayout(value);
}

/** The Unit Instance's layout, as its console reads it: null where it follows the service. */
export function orgTodayLayout(ctx: AppContext, orgId: string): TodayLayout | null {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  return orgSettings(org).todayLayout;
}

const label = (id: TodayPanelId) => TODAY_PANELS.find((p) => p.id === id)?.label ?? id;
/** A layout in the words of the trail: the panels it hides, and whether it keeps Vantage's order. */
const said = (layout: TodayLayout | null) => {
  if (!layout) return 'follows the service';
  const shown = layout.hidden.length ? `hidden: ${layout.hidden.map(label).join(', ')}` : 'every panel shown';
  return sameLayout({ hidden: [], order: layout.order }, DEFAULT_TODAY_LAYOUT) ? shown : `${shown}, in its own order`;
};

/** Puts a Unit Instance's layout in force: kept with its settings, the change in its setting history and its trail. */
export function setOrgTodayLayout(ctx: AppContext, actor: Pick<SessionUser, 'id'>, orgId: string, value: unknown, ip?: string): TodayLayout | null {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  const after = checkTodayLayout(value);
  const settings = orgSettings(org);
  const before = settings.todayLayout;
  if (before === after || (before && after && sameLayout(before, after))) return before;
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE organizations SET settings = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...settings, todayLayout: after }), now(), orgId);
    recordChanges(ctx, { scope: 'org', orgId, actorId: actor.id }, ['todayLayout'], { todayLayout: before }, { todayLayout: after });
    audit(ctx, {
      actor_id: actor.id, action: 'unit_today_layout_updated', entity: 'organization', entity_id: orgId, org_id: orgId,
      detail: `Today’s layout: ${said(before)} → ${said(after)}`, ip,
    });
  })();
  return after;
}
