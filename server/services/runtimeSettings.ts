import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import { audit } from './audit.ts';
import { assertRuntimePatchAllowed } from './deployment.ts';
import { recordChanges } from './settingHistory.ts';
import { badRequest } from '../lib/errors.ts';
import { parse } from '../lib/http.ts';
import { normalizeMetrics } from '../../shared/constants.ts';
import { setCurrencySymbol } from '../../shared/metrics.ts';
import { laneRefusal } from '../../shared/aiModels.ts';
import { RUNTIME_HISTORY_KEYS, type RuntimeSettings } from '../../shared/settings.ts';
import { SIGN_IN_MESSAGE_MAX, messageProblem, tidyMessage } from '../../shared/messages.ts';
import { ACCENT_IDS, DENSITIES, TEXT_SIZES } from '../../shared/branding.ts';
import { MENU_GROUP_IDS, MODULE_IDS, menuOrderOk, readMenuOrder, readModulesOff } from '../../shared/modules.ts';
import { TODAY_PANEL_IDS, readTodayLayout } from '../../shared/todayLayout.ts';

/**
 * The service's settings a Vantage Administrator changes from the console (ADR-0011, ADR-0053): one way in, whether the
 * value is typed on a settings page (PUT /api/platform/runtime) or put back from its history (ADR-0074), so a value comes
 * back only if it would be accepted typed today.
 */

export const runtimeSchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  organizationName: z.string().trim().max(120).optional(),
  selfRegistration: z.boolean().optional(),
  aiEnabled: z.boolean().optional(),
  aiModels: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{1,99}$/)).max(30).optional(),
  aiDefaultModel: z.string().max(100).optional(),
  attachmentsEnabled: z.boolean().optional(),
  maradminsEnabled: z.boolean().optional(),
  selfServiceUnits: z.boolean().optional(),
  selfServiceUnitLimit: z.coerce.number().int().min(0).max(100).optional(),
  // The handling line on every report page and file (ADR-0020): one line, never blank, so no report goes out unmarked.
  reportMarking: z.string().trim().min(1, 'Every report carries a handling line.').max(120).regex(/^[^\r\n]*$/, 'One line.').optional(),
  // The service's brand (ADR-0078): one of the choices each offers, or null to follow Vantage's own.
  accent: z.enum(ACCENT_IDS).nullable().optional(),
  density: z.enum(DENSITIES).nullable().optional(),
  textSize: z.enum(TEXT_SIZES).nullable().optional(),
  // Modules and the menu (ADR-0079): the modules left out for every Unit Instance that follows the service, kept in the
  // list's order; the menu's groups, each once, in the order everyone sees them, or null for Vantage's own.
  modulesOff: z.array(z.enum(MODULE_IDS)).max(MODULE_IDS.length * 2).transform(readModulesOff).optional(),
  menuOrder: z.array(z.enum(MENU_GROUP_IDS)).refine(menuOrderOk, 'Every group of the menu, once each.').transform(readMenuOrder).nullable().optional(),
  // Today's panels for everyone who has not arranged their own (ADR-0080): those hidden, and their order; null for Vantage's.
  todayLayout: z.object({
    hidden: z.array(z.enum(TODAY_PANEL_IDS)).max(TODAY_PANEL_IDS.length * 2),
    order: z.array(z.enum(TODAY_PANEL_IDS)).max(TODAY_PANEL_IDS.length * 2),
  }).strict().transform(readTodayLayout).nullable().optional(),
  // Plain text on the sign-in page, line breaks kept; blank shows none.
  signInMessage: z.string().max(SIGN_IN_MESSAGE_MAX * 2).transform(tidyMessage).superRefine((text, issue) => {
    const problem = messageProblem(text, SIGN_IN_MESSAGE_MAX);
    if (problem) issue.addIssue({ code: 'custom', message: problem });
  }).optional(),
  metrics: z.object({
    currency_label: z.string().trim().min(1).max(30),
    currency_symbol: z.string().trim().max(4),
    value_types: z.array(z.object({ key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,29}$/, 'Keys are lowercase letters, digits, dash, underscore.'), label: z.string().trim().min(1, 'Give each value type a label.').max(40, 'Keep it to 40 characters.'), verb: z.string().trim().max(40, 'Keep it to 40 characters.').optional(), summable: z.boolean(), definition: z.string().trim().max(200).optional() })).min(1).max(20),
    categories: z.array(z.object({ name: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) })).min(1).max(40),
    unit_suggestions: z.array(z.string().trim().min(1).max(30)).max(60),
  }).optional(),
});

/**
 * A settings change as the audit trail keeps it: the settings whose value changed, whether sent or adjusted to fit (a
 * default model no longer offered), each switch, number or text before and after (text cut to 40 characters), and
 * lists by name. A save that changes nothing names nothing.
 */
function describeChange(before: Record<string, unknown>, after: Record<string, unknown>): { keys: string[]; detail: string } {
  const shown = (v: unknown) => (typeof v === 'string' ? JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v) : String(v));
  const scalar = (v: unknown) => typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string';
  const keys = Object.keys({ ...before, ...after }).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  const detail = keys.map((key) => (scalar(before[key]) && scalar(after[key]) ? `${key}: ${shown(before[key])} → ${shown(after[key])}` : key)).join(', ');
  return { keys, detail: detail || 'no change' };
}

export type RuntimePatch = z.infer<typeof runtimeSchema>;

/**
 * Checks a change to the service's settings as a typed one is checked, and answers it as it would be kept (trimmed, a
 * number read as one). Nothing is put in force: a draft is checked here when it is made (ADR-0075), and again by
 * updateRuntime when it is published.
 */
export function checkRuntimePatch(ctx: AppContext, body: unknown): RuntimePatch {
  // Maintenance has its own controls, with a reason and its own permission (ADR-0011); announcements have a start and an
  // end, and limits their ceilings and approvals (ADR-0053).
  if (body && typeof body === 'object' && 'maintenance' in body) throw badRequest('Start and end maintenance from the Maintenance page.', { code: 'use_maintenance' });
  if (body && typeof body === 'object' && 'announcement' in body) throw badRequest('Post announcements from the Announcements page.', { code: 'use_announcements' });
  if (body && typeof body === 'object' && 'limits' in body) throw badRequest('Change limits from the Limits page.', { code: 'use_limits' });
  const patch = parse(runtimeSchema, body);
  assertRuntimePatchAllowed(ctx.config, patch);
  // A model that would not read Vantage's drafting rules is never offered (shared/aiModels).
  const undraftable = (patch.aiModels || []).map(laneRefusal).find(Boolean);
  if (undraftable) throw badRequest(undraftable, { code: 'ai_model_lane' });
  const { metrics } = patch;
  if (metrics) {
    const keys = metrics.value_types.map((t) => t.key);
    if (new Set(keys).size !== keys.length) throw badRequest('Value type keys must be unique.');
    const names = metrics.categories.map((c) => c.name.toLowerCase());
    if (new Set(names).size !== names.length) throw badRequest('Category names must be unique.');
    if (!metrics.value_types.some((t) => t.summable)) throw badRequest('At least one value type must count toward the headline total.');
  }
  return patch;
}

/**
 * Checks the whole change, then puts it in force, saves it, writes each changed setting's history and the audit entry in
 * one transaction. A refused change leaves nothing in force; a failed save puts the settings in memory back.
 */
export function updateRuntime(ctx: AppContext, actor: Pick<SessionUser, 'id'>, body: unknown, ip?: string | null): RuntimeSettings {
  // The whole change is checked before any of it is in force: a refused save changes nothing, so nothing is in force
  // that is neither saved nor in the trail.
  const patch = checkRuntimePatch(ctx, body);
  const before = structuredClone(ctx.runtime) as unknown as Record<string, unknown>;
  const { metrics, ...rest } = patch;
  Object.assign(ctx.runtime, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
  if (metrics) ctx.runtime.metrics = normalizeMetrics(metrics);
  if (!ctx.runtime.aiModels.length) ctx.runtime.aiModels = [...ctx.config.ai.models];
  if (!ctx.runtime.aiModels.includes(ctx.runtime.aiDefaultModel)) ctx.runtime.aiDefaultModel = ctx.runtime.aiModels[0];
  const after = ctx.runtime as unknown as Record<string, unknown>;
  // entity_id names the settings that changed, runtime keys alone, so Feature flags can say who last changed each one.
  const change = describeChange(before, after);
  try {
    // The settings, each changed one's history with its values whole (ADR-0053), and the trail commit together.
    ctx.db.transaction(() => {
      ctx.saveRuntime();
      recordChanges(ctx, { scope: 'platform', actorId: actor.id }, RUNTIME_HISTORY_KEYS, before, after);
      audit(ctx, { actor_id: actor.id, action: 'edit_configuration', entity: 'platform', entity_id: change.keys.join(',') || null, detail: change.detail, ip });
    })();
  } catch (error) {
    Object.assign(ctx.runtime, before);
    throw error;
  }
  setCurrencySymbol(ctx.runtime.metrics.currency_symbol);
  return ctx.runtime;
}
