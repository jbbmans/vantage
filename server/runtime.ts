import type { Db } from './db/index.ts';
import type { AppConfig } from './config.ts';
import type { RuntimeSettings } from './context.ts';
import { metaGet } from './db/index.ts';
import { DEFAULT_METRICS, normalizeMetrics } from '../shared/constants.ts';
import { setCurrencySymbol } from '../shared/metrics.ts';
import { DEFAULT_REPORT_MARKING } from '../shared/reportCatalog.ts';
import { isLimitKey, type LimitKey } from '../shared/limits.ts';
import { readBrandChoices } from '../shared/branding.ts';
import { readMenuOrder, readModulesOff } from '../shared/modules.ts';
import { readTodayLayout } from '../shared/todayLayout.ts';

/** The limits a saved blob lowered, as whole numbers of known keys; anything else in it is dropped. */
function savedLimits(value: unknown): Partial<Record<LimitKey, number>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, n]) => isLimitKey(key) && Number.isSafeInteger(n) && (n as number) >= 0));
}

export function loadRuntime(db: Db, config: AppConfig): RuntimeSettings {
  const defaults: RuntimeSettings = {
    displayName: 'Vantage', organizationName: 'Marine Corps', selfRegistration: config.selfRegistration,
    aiEnabled: config.ai.enabled, aiModels: [...config.ai.models], aiDefaultModel: config.ai.defaultModel,
    attachmentsEnabled: config.attachments.enabled, maradminsEnabled: config.maradmins.enabled, maintenance: false, maintenanceWindow: null, metrics: DEFAULT_METRICS,
    selfServiceUnits: true, selfServiceUnitLimit: 5, reportMarking: DEFAULT_REPORT_MARKING, signInMessage: '', limits: {},
    accent: null, density: null, textSize: null, modulesOff: [], menuOrder: null, todayLayout: null,
  };
  let runtime = defaults;
  try {
    // The announcement an older build kept here has a table of its own since migration 047; a blob that still holds one
    // (an edited file) does not bring it back into the settings.
    const { announcement: _announcement, ...saved } = JSON.parse(metaGet(db, 'runtime') || '{}') as Partial<RuntimeSettings> & { announcement?: unknown };
    runtime = { ...defaults, ...saved, metrics: saved.metrics ? normalizeMetrics(saved.metrics) : DEFAULT_METRICS, limits: savedLimits(saved.limits), ...readBrandChoices(saved),
      modulesOff: readModulesOff(saved.modulesOff), menuOrder: readMenuOrder(saved.menuOrder), todayLayout: readTodayLayout(saved.todayLayout) };
    // A window belongs to maintenance that is on; one left behind with maintenance off (an edited file, an archive) is dropped.
    if (!runtime.maintenance) runtime.maintenanceWindow = null;
  } catch { /* unreadable runtime blob: defaults */ }
  setCurrencySymbol(runtime.metrics.currency_symbol);
  return runtime;
}

